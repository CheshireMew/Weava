import { WeavaError } from '@weava/contracts';
import type Database from 'better-sqlite3';
import { declaredCrawler, isAutomatedAgent } from './analytics-agents.ts';
import { dayInZone } from './analytics-dates.ts';
import { deviceInfo, referral, type AnalyticsContext } from './analytics-dimensions.ts';
import { collectSearch } from './analytics-discovery.ts';
import type { AnalyticsGeo } from './analytics-geo.ts';
import { AnalyticsIngress } from './analytics-ingress.ts';
import { normalizePath } from './paths.ts';
import {archivedRetryIds} from './analytics-archive.ts';
const retryWindow=7*86400000;
export class AnalyticsCollector {
  private ingress: AnalyticsIngress;
  constructor(private raw: Database.Database, private root: string, private geo: AnalyticsGeo) { this.ingress = new AnalyticsIngress(raw, root); }
  collect(value: any, agent: string, allowed: Set<string>, context: AnalyticsContext = {}) {
    try { return this.collectBatch(value, agent, allowed, context); }
    catch (error: any) {
      if (['SQLITE_BUSY', 'SQLITE_BUSY_SNAPSHOT', 'SQLITE_LOCKED'].includes(error.code))
        throw new WeavaError('统计明细正在整理，请稍后重试。', 503, { retryAfter: 1 });
      throw error;
    }
  }
  private collectBatch(value: any, agent: string, allowed: Set<string>, context: AnalyticsContext) {
    if (isAutomatedAgent(agent)) return { accepted: 0 };
    const batch = Array.isArray(value) ? value : [value];
    if (batch.length > 100) throw new WeavaError('事件数量过多。');
    this.ingress.reserve(context.ip ?? 'unknown', batch.length);
    let count = 0;
    const insert = this.raw.prepare('INSERT OR IGNORE INTO events VALUES(?,?,?,?,?,?,?,?,?,?,?)');
    const detail = this.raw.prepare(
      'INSERT OR IGNORE INTO event_context VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
    );
    const activity = this.raw.prepare('INSERT OR IGNORE INTO page_activity VALUES(?,?,0,0,0)');
    const findView = this.raw.prepare(
      "SELECT e.ts FROM events e WHERE e.id=? AND e.kind='view' AND e.visitor=? AND e.session=? AND e.path=?",
    );
    const pulse = this.raw.prepare(
      'UPDATE page_activity SET last_seen=MAX(last_seen,?),active_ms=MAX(active_ms,?),scroll=MAX(scroll,?),closed=CASE WHEN last_seen<=? THEN ? ELSE closed END WHERE view_id=?',
    );
    const country = this.geo.country(context.ip);
    this.raw.transaction(() => {
      const clock=Date.now(),archived=archivedRetryIds(this.raw,this.root,batch,clock,retryWindow);
      for (const item of batch) {
        if (
          !item ||
          !['view', 'click', 'event', 'pulse', 'search', 'search-click'].includes(item.kind) ||
          typeof item.path !== 'string'
        )
          continue;
        if (item.kind === 'event' && !/^[\w.:-]{1,80}$/.test(item.label ?? '')) continue;
        let path: string;
        try {
          path = normalizePath(item.path);
        } catch {
          continue;
        }
        if (!allowed.has(path) && !(path === '/search/' && ['view', 'click', 'event', 'search', 'search-click', 'pulse'].includes(item.kind))) continue;
        const ts = Date.parse(item.ts);
        if (!Number.isFinite(ts) || ts > clock + 300000 || ts < clock - retryWindow || archived.has(item.id))
          continue;
        if (!/^[\w-]{10,100}$/.test(item.id ?? '')) continue;
        const visitor = String(item.visitor || 'anonymous-' + item.id).slice(0, 100),
          session = String(item.session || item.id).slice(0, 100),
          at = new Date(ts).toISOString();
        if (item.kind === 'search' || item.kind === 'search-click') { count += collectSearch(this.raw, item, visitor, session, at, allowed); continue; }
        if (item.kind === 'pulse') {
          const view = findView.get(String(item.viewId || ''), visitor, session, path) as
            | { ts: string }
            | undefined;
          if (!view || ts < Date.parse(view.ts)) continue;
          const activeMs = Math.min(
            Math.max(0, Math.round(Number(item.activeMs) || 0)),
            Math.max(0, ts - Date.parse(view.ts)),
          );
          const scroll = Math.min(100, Math.max(0, Math.round(Number(item.scroll) || 0)));
          count += pulse.run(at, activeMs, scroll, at, item.closed ? 1 : 0, item.viewId).changes;
          continue;
        }
        const origin = referral(String(item.referrer || ''), context.origin, item.campaign);
        const added = insert.run(
          item.id,
          item.kind,
          at,
          path,
          visitor,
          session,
          String(item.url ?? '').slice(0, 4000),
          String(item.label ?? '').slice(0, 200),
          String(item.zone ?? 'body').slice(0, 100),
          origin.host,
          String(item.releaseId ?? '').slice(0, 100),
        ).changes;
        if (!added) continue;
        count++;
        const device = deviceInfo(agent, item.hints);
        detail.run(
          item.id,
          country,
          device.browser,
          device.os,
          device.device,
          device.model,
          String(context.language || item.language || '')
            .split(',')[0]
            .slice(0, 35),
          origin.channel,
          origin.engine,
          origin.source,
          origin.medium,
          origin.campaign,
          1,
        );
        if (item.kind === 'view') activity.run(item.id, at);
      }
    })();
    if (count) this.raw.prepare('UPDATE analytics_health SET last_accepted=? WHERE id=1').run(new Date().toISOString());
    return { accepted: count };
  }
  recordMissing(path: string, referrer: string, agent: string, network: string, timezone = 'Asia/Shanghai') {
    if (isAutomatedAgent(agent) || path.length > 2000) return;
    this.ingress.reserve(network, 1); let source = ''; try { const url = new URL(referrer); source = url.origin + url.pathname; } catch { }
    const time = new Date(), day = dayInZone(time, timezone);
    this.raw.prepare('INSERT INTO missing_requests VALUES(?,?,?,1,?) ON CONFLICT(day,path,referrer) DO UPDATE SET count=count+1,last_seen=excluded.last_seen').run(day, normalizePath(path), source, time.toISOString());
  }
  recordCrawler(path: string, agent: string, status: number, network = 'unknown') {
    const known = declaredCrawler(agent);
    if (!known) return;
    // Dropping telemetry must never make the actual article unavailable.
    try { this.ingress.reserve(network, 1); }
    catch (error) { if (error instanceof WeavaError && [429, 503].includes(error.status)) return; throw error; }
    this.raw
      .prepare('INSERT INTO crawler_requests VALUES(?,?,?,?,?)')
      .run(
        crypto.randomUUID(),
        new Date().toISOString(),
        normalizePath(path),
        known,
        status,
      );
  }
  status() { return { ...this.ingress.status(), lastAcceptedAt: (this.raw.prepare('SELECT last_accepted value FROM analytics_health WHERE id=1').get() as { value: string | null }).value }; }
}
