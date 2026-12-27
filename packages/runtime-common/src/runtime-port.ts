import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** A port override belongs to the live process, never to a stopped deployment. */
export function runtimePort(root: string, configured: number) {
  const file = join(root, 'runtime.json');
  if (!existsSync(file)) return configured;
  const runtime = JSON.parse(readFileSync(file, 'utf8'));
  if (
    runtime.status === 'stopped' ||
    !Number.isInteger(runtime.pid) ||
    runtime.pid <= 0 ||
    !Number.isInteger(runtime.port) ||
    runtime.port < 1 ||
    runtime.port > 65535
  )
    return configured;
  try {
    process.kill(runtime.pid, 0);
  } catch (error: any) {
    if (error.code !== 'EPERM') return configured;
  }
  return runtime.port as number;
}
