import {readFileSync, lstatSync} from 'node:fs';
import {join} from 'node:path';
import {WeavaError} from '@weava/contracts';
import {inside} from '../../runtime-common/src/paths.ts';
import {digestFile} from './file-io.ts';
import {SCHEMA_VERSION} from './schema-version.ts';

export type ArchiveCheck = (path:string, expected:string) => void;
export const checkArchiveFile: ArchiveCheck = (path, expected) => {
  if (!lstatSync(path, {throwIfNoEntry:false})?.isFile() || digestFile(path) !== expected)
    throw new WeavaError('归档文件缺失或校验失败。' + path);
};

export function historyFiles(root:string, id:string, expected:string, check:ArchiveCheck=checkArchiveFile, verify=true) {
  const folder=inside(join(root,'archives','history'),id);
  const path=join(folder,'manifest.json');
  check(path, expected);
  const manifest=JSON.parse(readFileSync(path,'utf8'));
  if (manifest.version!==1 || manifest.schemaVersion>SCHEMA_VERSION || manifest.id!==id ||
      !Array.isArray(manifest.files) || !['releases.jsonl','revisions.jsonl','objects.jsonl'].every(name =>
        manifest.files.some((file:{name:string}) => file.name===name)))
    throw new WeavaError('历史归档清单不完整或格式不兼容。' + id);
  if (verify) for (const file of manifest.files) check(inside(folder,file.name),file.hash);
  return {folder,manifest};
}

export function analyticsFile(root:string, id:string, expected:string, check:ArchiveCheck=checkArchiveFile) {
  if(!/^[a-f0-9-]{36}$/.test(id))throw new WeavaError('统计归档编号无效。');
  const path=join(root,'archives','analytics',id+'.sqlite');
  check(path,expected);
  return path;
}
