import type { Storage } from './storage.ts';
import type { OwnerSecurity } from './owner-security.ts';
import type { OwnerCredentials } from './owner-credentials.ts';
import { join } from 'node:path';
import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { validateAdminPath } from './admin-access.ts';
import { loadRelease } from './release-reader.ts';
import { WeavaError } from '@weava/contracts';
export class OwnerEndpoints {
  constructor(
    private store: Storage,
    private security: OwnerSecurity,
    private proof: OwnerCredentials,
    private root: string,
  ) {}
  cliToken() {
    return readFileSync(join(this.root, 'cli-token'), 'utf8');
  }
  adminPath() {
    return this.store.state('owner-admin-path') ?? '/admin';
  }
  retiredAdminPaths(): string[] {
    return JSON.parse(this.store.state('owner-retired-admin-paths') ?? '[]');
  }
  setAdminPath(path: string, source: 'browser' | 'cli' = 'cli', network = '') {
    validateAdminPath(path);
    const raw = this.store.raw
      .prepare('SELECT data FROM releases WHERE id=?')
      .get(this.store.state('release') ?? '') as { data: string } | undefined;
    const release = raw ? loadRelease(this.store.raw, raw.data) : null;
    const overlaps = (value: string) =>
      value.replace(/\/$/, '') === path || value.startsWith(path + '/');
    if (
      this.store.list('entry').some((row) => overlaps(row.value.path ?? '')) ||
      this.store.list('redirect').some((row) => overlaps(row.id)) ||
      release?.entries.some((entry) => overlaps(entry.path)) ||
      Object.keys(release?.redirects ?? {}).some(overlaps)
    )
      throw new WeavaError('后台地址与现有内容或跳转地址冲突。');
    const previous = this.adminPath();
    if (path !== previous)
      this.store.raw
        .transaction(() => {
          this.store.setState(
            'owner-retired-admin-paths',
            JSON.stringify(
              [...new Set([...this.retiredAdminPaths(), previous])].filter((item) => item !== path),
            ),
          );
          this.store.setState('owner-admin-path', path);
          this.security.record('admin-path-changed', network, source);
        })
        .immediate();
    return { adminPath: path };
  }
  async changeAdminPath(password: string, network: string, path: string, code?: string) {
    const verified = await this.proof.credentials(password, network, code);
    this.proof.assertCredentials(verified);
    return this.setAdminPath(path, 'browser', network);
  }
  rotateCliToken(revokeSessions = false, source: 'browser' | 'cli' = 'cli', network = '') {
    const token = randomBytes(32).toString('hex'),
      path = join(this.root, 'cli-token');
    const pending = path + '.pending-' + randomBytes(8).toString('hex');
    writeFileSync(pending, token, { flag: 'wx', mode: 0o600 });
    renameSync(pending, path);
    if (revokeSessions)
      this.store.raw
        .transaction(() => {
          this.proof.revokeAll();
        })
        .immediate();
    this.security.record('cli-token-rotated', network, source);
    return { updated: true as const, loginRequired: revokeSessions };
  }
  async rotateCredentials(password: string, network: string, revokeSessions: boolean, code?: string) {
    const verified = await this.proof.credentials(password, network, code);
    this.proof.assertCredentials(verified);
    return this.rotateCliToken(revokeSessions, 'browser', network);
  }
}
