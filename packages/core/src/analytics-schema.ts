import { WeavaError } from '@weava/contracts';
import Database from 'better-sqlite3';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { migrateAnalyticsDiscovery } from './analytics-discovery.ts';
import { analyticsFacts } from './analytics-facts.ts';
import { analyticsIndex } from './analytics-index.ts';
export interface AnalyticsDatabaseOptions { mode?: 'open' | 'migrate'; busyTimeoutMs?: number }
export function openAnalyticsDatabase(root: string, options: AnalyticsDatabaseOptions = {}) {
  const fresh = !existsSync(join(root, 'analytics.sqlite'));
  const raw = new Database(join(root, 'analytics.sqlite'));
  try {
    raw.pragma('journal_mode=WAL');
    const timeout = options.busyTimeoutMs ?? 5000;
    if (!Number.isSafeInteger(timeout) || timeout < 0) throw new WeavaError('统计数据库等待时间必须是非负整数毫秒。');
    raw.pragma('busy_timeout=' + timeout);
    raw.pragma('cache_size=-32768');
    const initialized = raw.prepare("SELECT 1 FROM sqlite_master WHERE name='weava_analytics_schema'").get();
    const schema = initialized ? (raw.prepare('SELECT version FROM weava_analytics_schema').get() as { version: number })?.version : 0;
    if (schema > 3) throw new WeavaError('统计数据库版本比当前程序新。');
    if (schema > 0 && schema < 3 && options.mode !== 'migrate' && process.env.WEAVA_DATABASE_MODE !== 'migrate') throw new WeavaError('统计数据库需要显式迁移，请使用 site update 或 site adopt。', 409);
    if (!schema && !fresh && options.mode !== 'migrate' && process.env.WEAVA_DATABASE_MODE !== 'migrate') throw new WeavaError('统计数据库需要显式迁移，请使用 site update 或 site adopt。', 409);
    if (!schema) {
      raw.exec(
        `CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY,kind TEXT NOT NULL,ts TEXT NOT NULL,path TEXT NOT NULL,visitor TEXT NOT NULL,session TEXT NOT NULL,url TEXT NOT NULL,label TEXT NOT NULL,zone TEXT NOT NULL,referrer TEXT NOT NULL,release_id TEXT NOT NULL);CREATE INDEX IF NOT EXISTS event_date ON events(ts,path);CREATE TABLE IF NOT EXISTS legacy_sources(id TEXT PRIMARY KEY,path TEXT NOT NULL,data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS historical_views(entry_id TEXT PRIMARY KEY,source_id TEXT NOT NULL,path TEXT NOT NULL,views INTEGER NOT NULL CHECK(views>=0),captured_at TEXT NOT NULL);`,
      );
      raw
        .exec(`CREATE TABLE IF NOT EXISTS event_context(event_id TEXT PRIMARY KEY,country TEXT NOT NULL,browser TEXT NOT NULL,os TEXT NOT NULL,device TEXT NOT NULL,model TEXT NOT NULL,language TEXT NOT NULL,channel TEXT NOT NULL,engine TEXT NOT NULL,source TEXT NOT NULL,medium TEXT NOT NULL,campaign TEXT NOT NULL,version INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS page_activity(view_id TEXT PRIMARY KEY,last_seen TEXT NOT NULL,active_ms INTEGER NOT NULL,scroll INTEGER NOT NULL,closed INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS activity_seen ON page_activity(last_seen,closed);
      CREATE INDEX IF NOT EXISTS event_session ON events(visitor,session,ts);
      CREATE INDEX IF NOT EXISTS event_kind_date ON events(kind,ts);`);
      raw.exec(
        'CREATE TABLE IF NOT EXISTS crawler_requests(id TEXT PRIMARY KEY,ts TEXT NOT NULL,path TEXT NOT NULL,agent TEXT NOT NULL,status INTEGER NOT NULL);CREATE INDEX IF NOT EXISTS crawler_date ON crawler_requests(ts,path);',
      );
      raw.transaction(() => {
        if (!raw.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='view_counts'").get()) {
          raw.exec(`CREATE TABLE view_counts(path TEXT PRIMARY KEY,views INTEGER NOT NULL);
          INSERT INTO view_counts SELECT path,COUNT(*) FROM events WHERE kind='view' GROUP BY path;`);
        }
        raw.exec(`CREATE TRIGGER IF NOT EXISTS count_view_insert AFTER INSERT ON events WHEN NEW.kind='view' BEGIN
          INSERT INTO view_counts VALUES(NEW.path,1) ON CONFLICT(path) DO UPDATE SET views=views+1; END;
        CREATE TRIGGER IF NOT EXISTS count_view_delete AFTER DELETE ON events WHEN OLD.kind='view' BEGIN
          UPDATE view_counts SET views=views-1 WHERE path=OLD.path; END;
        CREATE TRIGGER IF NOT EXISTS count_view_update AFTER UPDATE OF kind,path ON events BEGIN
          UPDATE view_counts SET views=views-1 WHERE OLD.kind='view' AND path=OLD.path;
          INSERT INTO view_counts SELECT NEW.path,1 WHERE NEW.kind='view' ON CONFLICT(path) DO UPDATE SET views=views+1; END;`);
      }).immediate();
      analyticsIndex(raw);
      analyticsFacts(raw);
      raw.exec('CREATE TABLE IF NOT EXISTS weava_analytics_schema(version INTEGER NOT NULL); INSERT INTO weava_analytics_schema VALUES(1);');
    }
    if (schema < 3) raw.transaction(() => { migrateAnalyticsDiscovery(raw); raw.prepare('UPDATE weava_analytics_schema SET version=3').run(); }).immediate();
    return raw;
  } catch (error) { raw.close(); throw error; }
}
