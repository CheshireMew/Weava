import type { Storage } from './storage.ts';
import type { OwnerSecurity } from './owner-security.ts';
import type { OwnerCredentials } from './owner-credentials.ts';
import { randomBytes } from 'node:crypto';
import { digest } from '../../runtime-common/src/identity.ts';
import { UAParser } from 'ua-parser-js';
export class OwnerSessions {
  constructor(
    private store: Storage,
    private security: OwnerSecurity,
    private proof: OwnerCredentials,
  ) {}
  async login(
    password: string,
    network = 'local',
    options: { code?: string; username?: string; userAgent?: string } = {},
  ) {
    const verified = await this.proof.credentials(
      password,
      network,
      options.code,
      options.username,
      'login',
    );
    const token = randomBytes(32).toString('hex');
    this.store.raw
      .transaction(() => {
        this.proof.assertCredentials(verified);
        // Upgrade only after full login proof. Existing browser sessions stay valid;
        // a concurrent password change is checked again before either write.
        if (verified.upgraded) this.store.setState('owner', verified.upgraded);
        this.store.raw
          .prepare('INSERT INTO sessions(token,expires) VALUES(?,?)')
          .run(digest(token), Date.now() + 7 * 86400000);
        this.store.raw
          .prepare('INSERT INTO owner_sessions VALUES(?,?,?,?)')
          .run(digest(token), Date.now(), Date.now(), (options.userAgent ?? '').slice(0, 300));
        this.store.raw
          .prepare(
            'UPDATE sessions SET expires=0 WHERE token IN (SELECT token FROM sessions WHERE expires>? ORDER BY expires DESC LIMIT -1 OFFSET 20)',
          )
          .run(Date.now());
        this.security.record('login-succeeded', network);
      })
      .immediate();
    return token;
  }
  authenticate(token: string) {
    const id = digest(token), now = Date.now();
    const session = this.store.raw
      .prepare(
        'SELECT d.last_seen FROM sessions s LEFT JOIN owner_sessions d ON d.token=s.token WHERE s.token=? AND s.expires>?',
      )
      .get(id, now) as { last_seen: number | null } | undefined;
    if (!session) return false;
    if (session.last_seen !== null && session.last_seen < now - 60000) {
      // Activity bookkeeping can wait for the next request while a worker is writing.
      try {
        this.store.raw
          .prepare('UPDATE owner_sessions SET last_seen=? WHERE token=? AND last_seen<?')
          .run(now, id, now - 60000);
      } catch (error: any) {
        if (!['SQLITE_BUSY', 'SQLITE_BUSY_SNAPSHOT', 'SQLITE_LOCKED'].includes(error.code)) throw error;
      }
    }
    return true;
  }
  logout(token: string) {
    if (
      this.store.raw
        .prepare('UPDATE sessions SET expires=0 WHERE token=? AND expires>?')
        .run(digest(token), Date.now()).changes
    )
      this.security.record('logout');
  }
  async revokeSessions(password: string, network: string, id: string, token: string, code?: string) {
    const verified = await this.proof.credentials(password, network, code);
    this.proof.assertCredentials(verified);
    if (id === 'others')
      this.store.raw.prepare('UPDATE sessions SET expires=0 WHERE token<>?').run(digest(token));
    else this.store.raw.prepare('UPDATE sessions SET expires=0 WHERE token=?').run(id);
    this.security.record('sessions-revoked', network);
    return { ok: true as const };
  }
  list(token: string) {
    return (
      this.store.raw
        .prepare(
          'SELECT s.token id,s.expires,d.created_at createdAt,d.last_seen lastSeen,d.user_agent userAgent FROM sessions s LEFT JOIN owner_sessions d ON s.token=d.token WHERE s.expires>? ORDER BY s.expires DESC',
        )
        .all(Date.now()) as any[]
    ).map((row) => {
      const ua = new UAParser(row.userAgent ?? '').getResult();
      return {
        id: row.id,
        createdAt: row.createdAt ? new Date(row.createdAt).toISOString() : null,
        lastSeen: row.lastSeen ? new Date(row.lastSeen).toISOString() : null,
        expiresAt: new Date(row.expires).toISOString(),
        browser: ua.browser.name ?? '未知浏览器',
        os: ua.os.name ?? '未知系统',
        userAgent: row.userAgent ?? '旧登录会话',
        current: row.id === digest(token),
      };
    });
  }
}
