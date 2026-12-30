import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve, relative } from 'node:path';
import { API_VERSION } from '../../contracts/src/index.ts';
import { WeavaError } from '../../contracts/src/errors.ts';
import { digest } from './identity.ts';
import { inside } from './paths.ts';
import { verifyProgramDependencies, type DependencySnapshot, type DependencyCheck } from './program-dependencies.ts';

export interface ProgramManifest {
  version: 1;
  id: string;
  framework: string;
  apiVersion: number;
  schemaVersion: number;
  nodeMajor: number;
  platform?: string;
  upgradeProtocol?: number;
  createdAt: string;
  dependencies: string;
  dependencyPackages: { name: string; hash: string }[];
  dependencyFiles: DependencySnapshot['files'];
  dependencyLinks: DependencySnapshot['links'];
  files: { path: string; hash: string }[];
}

export const programEntries = [
  'runtime/weava.mjs',
  'runtime/worker.mjs',
  'runtime/check.mjs',
  'web/server/entry.mjs',
  'admin/index.html',
] as const;

/** Managed and legacy deployments share validation; only their required entry points differ. */
export function verifyProgram(input: string, options: { managed?: boolean } & DependencyCheck = {}) {
  const root = resolve(input),
    source = readFileSync(join(root, 'program.json'));
  const manifest = JSON.parse(source.toString('utf8').replace(/^\uFEFF/, '')) as ProgramManifest;
  if (
    manifest.version !== 1 ||
    typeof manifest.id !== 'string' ||
    manifest.apiVersion !== API_VERSION ||
    !Number.isSafeInteger(manifest.schemaVersion) ||
    manifest.nodeMajor !== Number(process.versions.node.split('.')[0]) ||
    (manifest.platform && manifest.platform !== process.platform) ||
    !Array.isArray(manifest.files) ||
    !manifest.files.length
  )
    throw new WeavaError('程序清单、平台或 Node/API 版本不兼容。');
  const required = [...programEntries, ...(options.managed ? ['runtime/manager.mjs'] : [])];
  for (const entry of required)
    if (!manifest.files.some((file) => file.path === entry))
      throw new WeavaError('程序缺少入口：' + entry);
  const files = new Map<string, string>();
  const key = (path: string) => process.platform === 'win32' ? path.toLowerCase() : path;
  const fail = (path: string): never => { throw new WeavaError('程序文件集合校验失败：' + path); };
  for (const file of manifest.files) {
    if (
      !file.path ||
      !['admin/', 'web/', 'runtime/'].some((prefix) => file.path.startsWith(prefix))
    )
      throw new WeavaError('程序清单包含非程序文件。');
    const path = inside(root, file.path);
    if (relative(root, path).replaceAll('\\', '/') !== file.path || files.has(key(file.path)))
      fail(file.path);
    files.set(key(file.path), file.hash);
  }
  function visit(folder: string) {
    const stat = lstatSync(folder, { throwIfNoEntry: false });
    if (!stat || stat.isSymbolicLink() || !stat.isDirectory()) fail(relative(root, folder));
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name), name = relative(root, path).replaceAll('\\', '/');
      if (entry.isDirectory()) visit(path);
      else if (!entry.isFile() || !files.has(key(name)) || digest(readFileSync(path)) !== files.get(key(name))) fail(name);
      else files.delete(key(name));
    }
  }
  for (const folder of ['admin', 'web', 'runtime']) visit(join(root, folder));
  if (files.size) fail(files.keys().next().value!);
  if (
    !Array.isArray(manifest.dependencyFiles) ||
    !manifest.dependencyFiles.length ||
    !Array.isArray(manifest.dependencyLinks)
  )
    throw new WeavaError('此旧程序版本尚未固定运行依赖，请重新构建并检查后再选择。');
  const dependencyStamp = verifyProgramDependencies(root, {
    files: manifest.dependencyFiles,
    links: manifest.dependencyLinks,
  }, options);
  return { root, manifest, manifestHash: digest(source), dependencyStamp };
}
