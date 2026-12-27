import type { Storage } from './storage.ts';
import type { OwnerSecurity } from './owner-security.ts';
import { randomBytes } from 'node:crypto';
import { digest } from '../../runtime-common/src/identity.ts';
import { openSecret, totpStep } from './two-factor.ts';
import { validateOwnerPassword } from './password-policy.ts';
import {
  currentPasswordHash,
  hashOwnerPassword,
  hashOwnerPasswordSync,
  verifyOwnerPassword,
} from './password-hash.ts';
import { WeavaError } from '@weava/contracts';

export class OwnerCredentials {
  private loginInFlight = 0;
  constructor(
    private store: Storage,
    private root: string,
    private security: OwnerSecurity,
  ) {}
  setOwner(password: string, source: 'browser' | 'cli' = 'cli', network = '') {
    validateOwnerPassword(password, this.profile().username);
    const existed = this.ownerExists();
    const stored = hashOwnerPasswordSync(password);
    this.store.raw
      .transaction(() => {
        this.store.setState('owner', stored);
        this.revokeAll();
        this.security.reset();
        this.security.record(existed ? 'password-reset' : 'account-initialized', network, source);
      })
      .immediate();
  }
  ownerExists() {
    return !!this.store.state('owner');
  }
  profile(): { username: string; displayName: string } {
    return JSON.parse(this.store.state('owner-profile') ?? '{"username":"owner","displayName":"站主"}');
  }
  private advanceSecurity() {
    this.store.setState('owner-security', randomBytes(16).toString('hex'));
  }
  assertCredentials(value: { stored: string; security: string | null }) {
    if (
      this.store.state('owner') !== value.stored ||
      this.store.state('owner-security') !== value.security
    )
      throw new WeavaError('账户已变化，请重新验证。', 409);
  }
  factor() {
    return JSON.parse(this.store.state('owner-totp') ?? 'null') as {
      secret: string;
      lastStep: number;
      recovery: string[];
    } | null;
  }
  async credentials(
    password: string,
    network: string,
    code = '',
    username?: string,
    scope: 'login' | 'account' = 'account',
    complete = true,
  ) {
    if (password.length > 1024) throw new WeavaError('密码过长。', 400);
    const stored = this.store.state('owner');
    const security = this.store.state('owner-security');
    if (!stored) throw new WeavaError('请先设置站主密码。', 403);
    if (this.loginInFlight >= 2)
      throw new WeavaError('登录请求较多，请稍后重试。', 429, {
        retryAfter: 1,
        retryAt: Date.now() + 1000,
      });
    this.security.reserve(scope, network);
    this.loginInFlight++;
    try {
      const valid = await verifyOwnerPassword(password, stored);
      if (!valid || (username !== undefined && username !== this.profile().username)) {
        this.security.failed(scope, network);
        throw new WeavaError('账号或密码不正确。', 401);
      }
      if (this.store.state('owner') !== stored || this.store.state('owner-security') !== security)
        throw new WeavaError('密码已重置，请使用新密码登录。', 401);
      try {
        this.verifyFactor(code);
      } catch (error) {
        if (error instanceof WeavaError && error.status === 401) this.security.failed(scope, network);
        throw error;
      }
      const upgraded =
        scope === 'login' && !currentPasswordHash(stored)
          ? await hashOwnerPassword(password)
          : undefined;
      if (complete) this.security.succeeded(scope, network);
      return { stored, security, upgraded };
    } finally {
      this.loginInFlight--;
    }
  }
  private verifyFactor(code: string) {
    const factor = this.factor();
    if (!factor) return;
    const cleaned = code.trim().replace(/[\s-]/g, '').toUpperCase();
    this.store.raw
      .transaction(() => {
        const current = this.factor();
        if (!current || current.secret !== factor.secret)
          throw new WeavaError('账户验证设置已变化，请重新验证。', 409);
        const step = totpStep(openSecret(this.root, current.secret), cleaned);
        if (step !== null && step > current.lastStep) current.lastStep = step;
        else {
          const index = current.recovery.indexOf(digest(cleaned));
          if (index < 0)
            throw new WeavaError('请输入有效且未使用的验证码或恢复码。', 401, { requiresCode: true });
          current.recovery.splice(index, 1);
          this.security.record('recovery-code-used');
        }
        this.store.setState('owner-totp', JSON.stringify(current));
      })
      .immediate();
  }
  revokeAll() {
    this.advanceSecurity();
    this.store.raw.prepare('UPDATE sessions SET expires=0').run();
  }
  async hashForAccess(password: string) {
    if (this.loginInFlight >= 2)
      throw new WeavaError('验证请求较多，请稍后重试。', 429, {
        retryAfter: 1,
        retryAt: Date.now() + 1000,
      });
    this.loginInFlight++;
    let stored: string;
    try {
      stored = await hashOwnerPassword(password);
    } finally {
      this.loginInFlight--;
    }
    return stored;
  }
}
