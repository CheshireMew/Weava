import { it, expect } from 'vitest';
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { Site } from '@weava/core';
import { atomic, json, loadInstallation } from '../packages/manager/src/state.ts';
import { requestHost } from '../packages/manager/src/host.ts';
import { freePort } from '../packages/manager/src/probe-server.ts';
import { transitionSite } from '../packages/manager/src/site-transition.ts';
import { recoverSite, changeSiteFeatures, pickSite } from '../packages/manager/src/site-service.ts';
import { fixtureProgram } from './fixtures/managed-program.ts';
import { runtimePort } from '../packages/runtime-common/src/runtime-port.ts';
import { authoredFingerprint, fileHash } from '../packages/manager/src/recovery.ts';
import { digest } from '../packages/runtime-common/src/identity.ts';

const web = `
import {createServer} from 'node:http';
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
const root=process.env.WEAVA_SITE,port=Number(process.env.PORT),settings=JSON.parse(readFileSync(join(root,'site.json')));
const mode=()=>readFileSync(join(root,'mode'),'utf8');
writeFileSync(join(root,'runtime.json'),JSON.stringify({pid:process.pid,port,status:'running'}));
const server=createServer((q,r)=>{
 if(q.url==='/' && (settings.features.length===0 || mode()==='invalid'))r.statusCode=500;
 r.end(JSON.stringify({nonce:process.env.WEAVA_RUN_NONCE,features:settings.features,https:process.env.WEAVA_REQUIRE_HTTPS,backup:process.env.WEAVA_BACKUP_ROOT}));
});
server.listen(port,'127.0.0.1');
process.on('message',m=>{
 if(m.action==='shutdown')return server.close(()=>process.exit(0));
 if(m.action==='resume' && mode()==='lost'){
   writeFileSync(join(root,'cli-token'),'newly-written');
   process.send({controlId:m.controlId,error:'lost reply'});return;
 }
 process.send({controlId:m.controlId,value:true});
});`;
it('rolls back an unactivated adoption, retains post-activation writes and recovers features on the real host', async () => {
  const home = join(
    process.env.WEAVA_TEST_OUTPUT ?? 'D:/Tools/cache/weava/tests',
    'transition-' + randomUUID(),
  );
  const root = join(home, 'legacy'),
    port = await freePort(),
    override = await freePort();
  fixtureProgram(home, web);
  mkdirSync(join(home, 'manager'));
  writeFileSync(
    join(home, 'manager/manager.mjs'),
    `import{createRequire}from'node:module';import{pathToFileURL}from'node:url';const require=createRequire(${JSON.stringify(resolve('package.json'))});const{tsImport}=await import(pathToFileURL(require.resolve('tsx/esm/api')).href);await tsImport(${JSON.stringify(pathToFileURL(resolve('packages/manager/src/index.ts')).href)},import.meta.url);`,
  );
  const site = new Site(root);
  const revisions = site.store.raw
    .prepare(
      "SELECT revision,scope,id,data FROM revisions WHERE scope IN ('entry','settings','type','term','layout','media') ORDER BY revision",
    )
    .all();
  expect(authoredFingerprint(root).history).toBe(digest(JSON.stringify(revisions)));
  site.close();
  expect(fileHash(join(root, 'weava.sqlite'))).toBe(
    digest(readFileSync(join(root, 'weava.sqlite'))),
  );
  const mode = (value: string) => writeFileSync(join(root, 'mode'), value);
  atomic(join(root, 'site.json'), { version: 1, port, features: ['media'] });
  try {
    mode('invalid');
    await expect(transitionSite(home, 'legacy', undefined, root)).rejects.toThrow(/500/);
    expect(loadInstallation(home).sites.legacy).toBeUndefined();
    expect(json(join(root, 'site.json')).version).toBe(1);
    expect(existsSync(join(root, 'program.json'))).toBe(false);
    mode('lost');
    await expect(transitionSite(home, 'legacy', undefined, root)).rejects.toThrow(/保留数据/);
    expect(json(join(root, '.weava-update.json')).writesEnabled).toBe(true);
    mode('ok');
    await recoverSite(home, 'legacy');
    expect(readFileSync(join(root, 'cli-token'), 'utf8')).toBe('newly-written');
    expect(loadInstallation(home).sites.legacy.adoption).toBeUndefined();
    await requestHost(home, 'stop', { id: 'legacy' });
    await requestHost(home, 'start', {
      id: 'legacy',
      port: override,
      server: { origin: 'https://site.example', backupRoot: join(home, 'private') },
    });
    expect(runtimePort(root, port)).toBe(override);
    const s = pickSite(home, 'legacy');
    await expect(changeSiteFeatures(home, s, [])).rejects.toThrow(/500/);
    expect(json(join(root, 'site.json')).features).toEqual(['media']);
    expect(await (await fetch('http://127.0.0.1:' + override + '/')).json()).toMatchObject({
      features: ['media'],
      https: '1',
      backup: join(home, 'private'),
    });
    await requestHost(home, 'shutdown');
    await new Promise((r) => setTimeout(r, 500));
    atomic(join(root, '.weava-preparation.json'), {
      status: 'activation-failed',
      operation: 'check',
      launch: { port: override },
    });
    atomic(join(root, '.weava-update.json'), {
      ...json<Record<string, unknown>>(join(root, '.weava-update.json')),
      status: 'activating',
      online: { operation: 'check' },
      launch: { port: override },
    });
    await expect(recoverSite(home, 'legacy')).resolves.toMatchObject({ dataPreserved: true });
    expect(runtimePort(root, port)).toBe(override);
  } finally {
    await requestHost(home, 'shutdown', { timeoutMs: 5000 }).catch(() => {});
  }
}, 90000);
