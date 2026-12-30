import { once } from 'node:events';
import { lstatSync, unlinkSync } from 'node:fs';
import { createConnection } from 'node:net';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

async function clearStaleSocket(path: string) {
  const before = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  if (!before) return true; // The previous manager finished closing.
  if (!before.isSocket()) return false;

  const probe = createConnection(path);
  try {
    await once(probe, 'connect', { signal: AbortSignal.timeout(1500) });
    return false;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return true;
    if (code !== 'ECONNREFUSED') throw error;
  } finally {
    probe.destroy();
  }

  const current = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  if (!current) return true;
  if (
    !current.isSocket() ||
    current.dev !== before.dev ||
    current.ino !== before.ino ||
    current.ctimeNs !== before.ctimeNs
  )
    return false;

  unlinkSync(path);
  return true;
}

/** Serialize bind and recovery so two starters cannot unlink each other's new socket. */
export async function listenUnixSocket(path: string, bind: () => Promise<void>) {
  const lock = new DatabaseSync(join(dirname(path), 'installation.access.sqlite'));
  try {
    lock.exec('PRAGMA busy_timeout=3000; BEGIN IMMEDIATE');
    try {
      await bind();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE' || !(await clearStaleSocket(path)))
        throw error;
      await bind();
    }
  } finally {
    lock.close();
  }
}
