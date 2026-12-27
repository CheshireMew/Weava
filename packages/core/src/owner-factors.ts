import type { Storage } from './storage.ts';
import type { OwnerSecurity } from './owner-security.ts';
import type { OwnerCredentials } from './owner-credentials.ts';
import { randomBytes } from 'node:crypto';
import { digest } from '../../runtime-common/src/identity.ts';
import { newTotpSecret, sealSecret, openSecret, totpStep } from './two-factor.ts';
import { WeavaError } from '@weava/contracts';

const newRecoveryCodes = () =>
  Array.from({ length: 10 }, () => randomBytes(10).toString('hex').toUpperCase());
export class OwnerFactors {
  constructor(
    private store: Storage,
    private security: OwnerSecurity,
    private proof: OwnerCredentials,
    private root: string,
  ) {}
  async beginTwoFactor(password: string, network: string) {
    const verified = await this.proof.credentials(password, network);
    this.proof.assertCredentials(verified);
    if (this.proof.factor()) throw new WeavaError('两步验证已经启用。');
    const secret = newTotpSecret();
    this.store.setState(
      'owner-totp-pending',
      JSON.stringify({ secret: sealSecret(this.root, secret), expires: Date.now() + 600000 }),
    );
    return {
      secret,
      uri:
        'otpauth://totp/' +
        encodeURIComponent('Weava:' + this.proof.profile().username) +
        '?secret=' +
        secret +
        '&issuer=Weava&algorithm=SHA1&digits=6&period=30',
    };
  }
  async confirmTwoFactor(password: string, network: string, code: string) {
    const verified = await this.proof.credentials(password, network, '', undefined, 'account', false);
    const pending = JSON.parse(this.store.state('owner-totp-pending') ?? 'null');
    const step =
      pending && pending.expires > Date.now()
        ? totpStep(openSecret(this.root, pending.secret), code.trim())
        : null;
    if (step === null) {
      this.security.failed('account', network);
      throw new WeavaError('验证码无效或设置已过期，请重新设置。');
    }
    const recoveryCodes = newRecoveryCodes();
    this.store.raw
      .transaction(() => {
        this.proof.assertCredentials(verified);
        if (this.store.state('owner-totp-pending') !== JSON.stringify(pending))
          throw new WeavaError('两步验证设置已变化，请重新设置。', 409);
        if (this.proof.factor()) throw new WeavaError('两步验证设置已变化。', 409);
        this.store.setState(
          'owner-totp',
          JSON.stringify({
            secret: pending.secret,
            lastStep: step,
            recovery: recoveryCodes.map((value) => digest(value)),
          }),
        );
        this.store.setState('owner-totp-pending', 'null');
        this.proof.revokeAll();
        this.security.record('two-factor-enabled', network);
        this.security.succeeded('account', network);
      })
      .immediate();
    return { recoveryCodes };
  }
  async disableTwoFactor(password: string, network: string, code: string) {
    const verified = await this.proof.credentials(password, network, code);
    this.proof.assertCredentials(verified);
    this.resetTwoFactor('browser', network);
    return { ok: true as const };
  }
  resetTwoFactor(source: 'browser' | 'cli' = 'cli', network = '') {
    this.store.raw
      .transaction(() => {
        this.store.setState('owner-totp', 'null');
        this.store.setState('owner-totp-pending', 'null');
        this.proof.revokeAll();
        this.security.record(
          source === 'cli' ? 'two-factor-reset' : 'two-factor-disabled',
          network,
          source,
        );
      })
      .immediate();
  }
  async renewRecoveryCodes(password: string, network: string, code: string) {
    const verified = await this.proof.credentials(password, network, code);
    const recoveryCodes = newRecoveryCodes();
    this.store.raw
      .transaction(() => {
        this.proof.assertCredentials(verified);
        const factor = this.proof.factor();
        if (!factor) throw new WeavaError('请先启用两步验证。');
        factor.recovery = recoveryCodes.map((value) => digest(value));
        this.store.setState('owner-totp', JSON.stringify(factor));
        this.proof.revokeAll();
        this.security.record('recovery-codes-renewed', network);
      })
      .immediate();
    return { recoveryCodes };
  }
}
