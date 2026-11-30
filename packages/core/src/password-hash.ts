import { randomBytes, scrypt, scryptSync, timingSafeEqual } from 'node:crypto';

// OWASP's 32 MiB / p=3 scrypt configuration bounds memory for concurrent logins.
// Persist its parameters so later defaults cannot silently change verification.
const current = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const legacy = { N: 16384, r: 8, p: 1, maxmem: 32 * 1024 * 1024 };
const currentPattern = /^scrypt\$32768\$8\$3\$([a-f0-9]{32})\$([a-f0-9]{128})$/;
const legacyPattern = /^([^:]{1,128}):([a-f0-9]{128})$/;
const encode = (salt: string, key: Buffer) => `scrypt$32768$8$3$${salt}$${key.toString('hex')}`;

function derive(password: string, salt: string, options: typeof current) {
  return new Promise<Buffer>((resolve, reject) =>
    scrypt(password, salt, 64, options, (error, key) => error ? reject(error) : resolve(key)),
  );
}
export function currentPasswordHash(stored: string) { return currentPattern.test(stored); }
export function hashOwnerPasswordSync(password: string) {
  const salt = randomBytes(16).toString('hex');
  return encode(salt, scryptSync(password, salt, 64, current));
}
export async function hashOwnerPassword(password: string) {
  const salt = randomBytes(16).toString('hex');
  return encode(salt, await derive(password, salt, current));
}
export async function verifyOwnerPassword(password: string, stored: string) {
  const modern = currentPattern.exec(stored), old = legacyPattern.exec(stored);
  const parsed = modern ?? old;
  if (!parsed) return false;
  const actual = await derive(password, parsed[1], modern ? current : legacy);
  return timingSafeEqual(actual, Buffer.from(parsed[2], 'hex'));
}
