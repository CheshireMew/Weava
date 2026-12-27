import { WeavaError } from '@weava/contracts';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { atomicJson, walk } from '../../runtime-common/src/files.ts';
import { canonicalPath, inside, pathWithin } from '../../runtime-common/src/paths.ts';
import { uuid } from '../../runtime-common/src/identity.ts';
import { digestFile } from './file-io.ts';
import type { Site } from './site.ts';

interface Change {
  path: string;
  previous: boolean;
  hash: string;
}
interface Journal {
  id: string;
  files: Change[];
}
export const pendingImport = (root: string) => canonicalPath(root) + '.import.json';
const work = (root: string, id: string) => canonicalPath(root) + '.import-' + id;
function move(from: string, to: string) {
  mkdirSync(dirname(to), { recursive: true });
  renameSync(from, to);
}
function fileUnder(root: string, path: string) {
  const file = inside(root, path);
  if (!pathWithin(root, file)) throw new WeavaError('迁移路径超出目标站。', 409);
  return file;
}

// A file can be in incoming, live or previous. Recovery itself is restartable:
// put displaced files back only after moving our own replacement out of the way.
export function recoverImportFiles(site: Pick<Site, 'root' | 'store'>) {
  const journal = pendingImport(site.root);
  if (!existsSync(journal)) return;
  const { id, files }: Journal = JSON.parse(readFileSync(journal, 'utf8'));
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new WeavaError('无法识别迁移记录。', 409);
  const dir = work(site.root, id);
  if (site.store.state('import-attempt') !== id) {
    for (const { path, previous, hash } of files.reverse()) {
      const next = fileUnder(join(dir, 'incoming'), path),
        prior = fileUnder(join(dir, 'previous'), path),
        live = fileUnder(site.root, path);
      if (!existsSync(next)) {
        if (!existsSync(live) || digestFile(live) !== hash)
          throw new WeavaError('迁移中断后文件已变化，请检查：' + path, 409);
        move(live, next);
      }
      if (existsSync(prior)) {
        if (existsSync(live)) throw new WeavaError('无法还原已变化的文件：' + path, 409);
        move(prior, live);
      } else if (previous && !existsSync(live))
        throw new WeavaError('缺少迁移前的文件：' + path, 409);
    }
  }
  // Retire the journal before collecting scratch files. A crash during cleanup
  // must never cause another rollback of the same attempt.
  renameSync(journal, join(dir, 'settled.json'));
  rmSync(dir, { recursive: true, force: true });
}

/** Only replacement files are staged. The receipt and database marker commit together. */
export async function withImportFiles<T>(
  site: Pick<Site, 'root' | 'store'>,
  prepare: (stage: string) => Promise<void>,
  activate: () => Promise<void>,
  commit: () => { result: T; report: unknown },
  receipt: string,
) {
  const id = uuid(),
    dir = work(site.root, id),
    stage = join(dir, 'incoming');
  const files: Change[] = [],
    journal = pendingImport(site.root);
  if (existsSync(journal)) throw new WeavaError('请先恢复未完成的迁移。', 409);
  mkdirSync(stage, { recursive: true });
  function plan(paths: string[]) {
    const changes: Change[] = [];
    for (const next of paths) {
      const path = relative(stage, next),
        live = fileUnder(site.root, path),
        previous = existsSync(live);
      const hash = digestFile(next);
      if (!previous || digestFile(live) !== hash) changes.push({ path, previous, hash });
    }
    files.push(...changes);
    atomicJson(journal, { id, files });
    for (const { path, previous } of changes) {
      const live = fileUnder(site.root, path);
      if (previous) move(live, join(dir, 'previous', path));
      move(join(stage, path), live);
    }
  }
  try {
    await prepare(stage);
    plan(walk(stage));
    await activate();
    return site.store.raw
      .transaction(() => {
        const { result, report } = commit();
        const path = fileUnder(stage, receipt);
        atomicJson(path, report);
        plan([path]);
        site.store.setState('import-attempt', id);
        return result;
      })
      .immediate();
  } finally {
    if (existsSync(journal)) recoverImportFiles(site);
    else rmSync(dir, { recursive: true, force: true });
  }
}
