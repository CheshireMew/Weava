import type { Storage } from './storage.ts';
import { validateOwnerName, validateOwnerPassword } from './password-policy.ts';
import { OwnerSecurity } from './owner-security.ts';
import { OwnerAccessLinks } from './owner-access-links.ts';
import { WeavaError } from '@weava/contracts';
import { OwnerCredentials } from './owner-credentials.ts';
import { OwnerSessions } from './owner-sessions.ts';
import { OwnerFactors } from './owner-factors.ts';
import { OwnerEndpoints } from './owner-endpoints.ts';

/** Account workflows share one verification budget and one transaction boundary. */
export class OwnerAuth {
  private security: OwnerSecurity;
  private proof: OwnerCredentials;
  private sessions: OwnerSessions;
  private factors: OwnerFactors;
  private endpoints: OwnerEndpoints;
  constructor(
    private store: Storage,
    root: string,
  ) {
    this.security = new OwnerSecurity(store);
    this.proof = new OwnerCredentials(store, root, this.security);
    this.sessions = new OwnerSessions(store, this.security, this.proof);
    this.factors = new OwnerFactors(store, this.security, this.proof, root);
    this.endpoints = new OwnerEndpoints(store, this.security, this.proof, root);
  }
  setOwner(...args: Parameters<OwnerCredentials['setOwner']>) {
    return this.proof.setOwner(...args);
  }
  ownerExists(...args: Parameters<OwnerCredentials['ownerExists']>) {
    return this.proof.ownerExists(...args);
  }
  login(...args: Parameters<OwnerSessions['login']>) {
    return this.sessions.login(...args);
  }
  authenticate(...args: Parameters<OwnerSessions['authenticate']>) {
    return this.sessions.authenticate(...args);
  }
  logout(...args: Parameters<OwnerSessions['logout']>) {
    return this.sessions.logout(...args);
  }
  revokeSessions(...args: Parameters<OwnerSessions['revokeSessions']>) {
    return this.sessions.revokeSessions(...args);
  }
  beginTwoFactor(...args: Parameters<OwnerFactors['beginTwoFactor']>) {
    return this.factors.beginTwoFactor(...args);
  }
  confirmTwoFactor(...args: Parameters<OwnerFactors['confirmTwoFactor']>) {
    return this.factors.confirmTwoFactor(...args);
  }
  disableTwoFactor(...args: Parameters<OwnerFactors['disableTwoFactor']>) {
    return this.factors.disableTwoFactor(...args);
  }
  resetTwoFactor(...args: Parameters<OwnerFactors['resetTwoFactor']>) {
    return this.factors.resetTwoFactor(...args);
  }
  renewRecoveryCodes(...args: Parameters<OwnerFactors['renewRecoveryCodes']>) {
    return this.factors.renewRecoveryCodes(...args);
  }
  adminPath(...args: Parameters<OwnerEndpoints['adminPath']>) {
    return this.endpoints.adminPath(...args);
  }
  retiredAdminPaths(...args: Parameters<OwnerEndpoints['retiredAdminPaths']>) {
    return this.endpoints.retiredAdminPaths(...args);
  }
  setAdminPath(...args: Parameters<OwnerEndpoints['setAdminPath']>) {
    return this.endpoints.setAdminPath(...args);
  }
  changeAdminPath(...args: Parameters<OwnerEndpoints['changeAdminPath']>) {
    return this.endpoints.changeAdminPath(...args);
  }
  cliToken(...args: Parameters<OwnerEndpoints['cliToken']>) {
    return this.endpoints.cliToken(...args);
  }
  rotateCliToken(...args: Parameters<OwnerEndpoints['rotateCliToken']>) {
    return this.endpoints.rotateCliToken(...args);
  }
  rotateCredentials(...args: Parameters<OwnerEndpoints['rotateCredentials']>) {
    return this.endpoints.rotateCredentials(...args);
  }
  private accessGrant(token: string, network: string) {
    this.security.reserve('access', network);
    try {
      return new OwnerAccessLinks(this.store.raw).inspect(token);
    } catch (error) {
      this.security.failed('access', network);
      throw error;
    }
  }
  accessInfo(token: string, network: string) {
    return this.accessGrant(token, network);
  }
  async completeAccess(
    token: string,
    network: string,
    value: { username: string; password: string; confirmPassword: string },
  ) {
    this.accessGrant(token, network);
    validateOwnerName(value.username);
    validateOwnerPassword(value.password, value.username);
    if (value.password !== value.confirmPassword) throw new WeavaError('两次输入的密码不一致。');
    const stored = await this.proof.hashForAccess(value.password);
    return new OwnerAccessLinks(this.store.raw).consume(token, (grant) => {
      this.store.setState(
        'owner-profile',
        JSON.stringify({ ...this.proof.profile(), username: value.username }),
      );
      this.store.setState('owner', stored);
      if (grant.resetTwoFactor) {
        this.store.setState('owner-totp', 'null');
        this.store.setState('owner-totp-pending', 'null');
      }
      this.proof.revokeAll();
      this.security.reset();
      this.security.succeeded('access', network);
      this.security.record(
        grant.mode === 'initialize' ? 'account-initialized' : 'account-recovered',
        network,
      );
      return { ok: true as const, username: value.username, adminPath: this.adminPath() };
    });
  }
  account(token: string) {
    const factor = this.proof.factor();
    return {
      ...this.proof.profile(),
      adminPath: this.adminPath(),
      twoFactorEnabled: !!factor,
      recoveryCodesRemaining: factor?.recovery.length ?? 0,
      events: this.security.events(),
      sessions: this.sessions.list(token),
    };
  }
  async updateAccount(
    password: string | undefined,
    network: string,
    value: { username: string; displayName: string; newPassword?: string; code?: string },
  ) {
    validateOwnerName(value.username);
    if (!value.displayName.trim() || value.displayName.length > 80)
      throw new WeavaError('显示名需要 1～80 个字符。');
    if (value.newPassword) validateOwnerPassword(value.newPassword, value.username);
    const renamed = this.proof.profile().username !== value.username;
    const verified =
      renamed || value.newPassword
        ? await this.proof.credentials(password ?? '', network, value.code)
        : undefined;
    this.store.raw
      .transaction(() => {
        if (verified) this.proof.assertCredentials(verified);
        else if (this.proof.profile().username !== value.username)
          throw new WeavaError('账户名已变化，请重新读取账户。', 409);
        this.store.setState(
          'owner-profile',
          JSON.stringify({ username: value.username, displayName: value.displayName.trim() }),
        );
        if (value.newPassword) this.setOwner(value.newPassword, 'browser', network);
        else if (renamed) {
          this.proof.revokeAll();
        }
        this.security.record('account-updated', network);
      })
      .immediate();
    return { ok: true as const, loginRequired: !!value.newPassword || renamed };
  }
  recoverAccount(
    username: string,
    password: string,
    options: { resetTwoFactor?: boolean; rotateCliToken?: boolean } = {},
  ) {
    validateOwnerName(username);
    validateOwnerPassword(password, username);
    this.store.raw
      .transaction(() => {
        this.store.setState('owner-profile', JSON.stringify({ ...this.proof.profile(), username }));
        this.setOwner(password);
        if (options.resetTwoFactor) this.resetTwoFactor();
        this.security.record('account-recovered', '', 'cli');
      })
      .immediate();
    if (options.rotateCliToken) this.rotateCliToken(true);
    return { updated: true, username, loginRequired: true, cliTokenRotated: !!options.rotateCliToken };
  }
}
