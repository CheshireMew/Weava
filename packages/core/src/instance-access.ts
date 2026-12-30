import Database from 'better-sqlite3';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { processAlive, workerAlive } from '../../runtime-common/src/process-owner.ts';
export { processAlive } from '../../runtime-common/src/process-owner.ts';
import { dirname, join } from 'node:path';
import { WeavaError } from '../../contracts/src/errors.ts';
import { canonicalPath as canonical } from './paths.ts';

import {pendingImport} from './import-files.ts';
interface LeaseRow { id: string; pid: number; role: 'writer' | 'maintenance' }
interface Maintenance { root: string; id: string; owner?: string }
const context = new AsyncLocalStorage<Maintenance>();
export interface InstanceWriter { id: string; release(): void }

const coordinatorPath = (root: string) => canonical(root) + '.access.sqlite';
function coordinator(root: string) {
  const path = coordinatorPath(root);
  mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.pragma('busy_timeout=5000');
  db.exec("CREATE TABLE IF NOT EXISTS leases(id TEXT PRIMARY KEY,pid INTEGER NOT NULL,role TEXT NOT NULL CHECK(role IN ('writer','maintenance')))");
  return db;
}
// Preserve the three-column table shared with older programs. Lease IDs are
// opaque tokens. For old UUIDs the last database write is an upper bound.
const leaseId = () => Date.now() + ':' + randomUUID();
function active(db: Database.Database, maintenanceOnly = false) {
  const rows = db.prepare('SELECT id,pid,role FROM leases').all() as LeaseRow[];
  return rows.filter((row) => {
    const at = row.id.includes(':') ? Number(row.id.split(':')[0]) : statSync(db.name).mtimeMs;
    if (maintenanceOnly && row.role === 'writer' && row.id.includes(':') && processAlive(row.pid)) return false;
    if (processAlive(row.pid, at)) return true;
    db.prepare('DELETE FROM leases WHERE id=?').run(row.id);
    return false;
  });
}
function release(root: string, id: string) {
  const db = coordinator(root);
  try { db.prepare('DELETE FROM leases WHERE id=? AND pid=?').run(id, process.pid); }
  finally { db.close(); }
}
function delegated(root: string) {
  const current = context.getStore();
  if (current?.root === canonical(root)) return current;
  if (process.env.WEAVA_MAINTENANCE_ROOT === canonical(root) && process.env.WEAVA_MAINTENANCE_TOKEN)
    return { root: canonical(root), id: process.env.WEAVA_MAINTENANCE_TOKEN };
  return undefined;
}
export function acquireInstanceWriter(root: string): InstanceWriter {
  const id = leaseId(), db = coordinator(root), permit = delegated(root);
  try {
    db.transaction(() => {
      const maintenance = active(db, true).find((row) => row.role === 'maintenance');
      if(!permit && existsSync(pendingImport(root)))throw new WeavaError('迁移曾中断，请先重新执行原迁移以恢复文件。',409);
      if (maintenance && maintenance.id !== permit?.id) throw new WeavaError('站点正在离线维护，请等待维护结束后重试。', 409);
      db.prepare("INSERT INTO leases VALUES(?,?,'writer')").run(id, process.pid);
    }).immediate();
  } finally { db.close(); }
  let released = false;
  return { id, release() { if (!released) { release(root, id); released = true; } } };
}

export function assertServiceStopped(root: string) {
  const file = join(root, 'runtime.json');
  if (!existsSync(file)) return;
  const runtime = JSON.parse(readFileSync(file, 'utf8'));
  if (runtime.status !== 'stopped' && processAlive(runtime.pid, runtime.startedAt)) throw new WeavaError('站点服务仍在运行，请先停止服务。', 409);
}
function assertLegacyWorkersStopped(root: string) {
  const file = join(root, 'weava.sqlite');
  if (!existsSync(file)) return;
  const db = new Database(file, { readonly: true, fileMustExist: true });
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='jobs'").get()) return;
    for (const row of db.prepare("SELECT data FROM jobs WHERE status IN ('queued','running')").iterate() as Iterable<{ data: string }>) {
      const job = JSON.parse(row.data);
      if (workerAlive(job)) throw new WeavaError('站点任务仍在写入，请等待任务结束后进行离线维护。', 409);
    }
  } finally { db.close(); }
}
export function assertMaintenanceAvailable(root: string) {
  assertServiceStopped(root); assertLegacyWorkersStopped(root);
  if (!existsSync(coordinatorPath(root))) return;
  const db = coordinator(root), permit = delegated(root);
  try {
    const busy = db.transaction(() => active(db).some((row) => row.id !== permit?.id && row.id !== permit?.owner)).immediate();
    if (busy) throw new WeavaError('站点仍被写入连接或任务占用，请等待关闭后进行离线维护。', 409);
  } finally { db.close(); }
}

/** Keep the lease across async preparation, validation, replacement and recovery.
 * An existing Storage can explicitly retain its one owned connection for VACUUM.
 * Other writers, including those in the same process, remain excluded. */
export function withInstanceMaintenance<T>(root: string, action: () => T, owner?: InstanceWriter): T {
  const key = canonical(root), existing = context.getStore();
  if (existing?.root === key) return action();
  assertServiceStopped(root); assertLegacyWorkersStopped(root);
  const inherited = delegated(root), id = inherited?.id ?? leaseId(), db = coordinator(root);
  try {
    db.transaction(() => {
      const rows = active(db);
      if(inherited && !rows.some(row=>row.id===id&&row.role==='maintenance'))
        throw new WeavaError('维护授权已失效，请重新检查升级。',409);
      if (rows.some((row) => row.id !== owner?.id && (!inherited || row.id !== id)))
        throw new WeavaError('站点仍被写入连接或任务占用，不能开始离线维护。', 409);
      if(!inherited)db.prepare("INSERT INTO leases VALUES(?,?,'maintenance')").run(id, process.pid);
    }).immediate();
  } finally { db.close(); }
  // An upgrade probe borrows its live parent's lease; only the parent releases it.
  if(inherited)return context.run({root:key,id,owner:owner?.id},action);
  let result: T;
  try { result = context.run({ root: key, id, owner: owner?.id }, action); }
  catch (error) { release(root, id); throw error; }
  if (result && typeof (result as unknown as PromiseLike<unknown>).then === 'function')
    return Promise.resolve(result).finally(() => release(root, id)) as T;
  release(root, id); return result;
}
export function maintenanceEnvironment(root: string) {
  const permit = delegated(root);
  return { WEAVA_MAINTENANCE_ROOT: permit?.root ?? '', WEAVA_MAINTENANCE_TOKEN: permit?.id ?? '' };
}
