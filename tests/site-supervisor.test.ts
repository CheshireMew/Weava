import { expect, it, vi } from 'vitest';
import { join } from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
import { Site } from '../packages/core/src/site.ts';
import { createSiteSupervisor } from '../packages/manager/src/site-supervisor.ts';
import { freePort } from '../packages/manager/src/probe-server.ts';
import { atomic, updateInstallation } from '../packages/manager/src/state.ts';
import { selection } from '../packages/manager/src/operations.ts';
import { fixtureProgram } from './fixtures/managed-program.ts';

const server = `
  import {createServer} from 'node:http';
  import {existsSync,readFileSync,writeFileSync} from 'node:fs';
  process.chdir(process.env.WEAVA_SITE);
  const attempt = existsSync('attempts') ? Number(readFileSync('attempts','utf8')) + 1 : 1;
  writeFileSync('attempts',String(attempt));
  if (attempt === 2 && existsSync('fail-second')) process.exit(9);
  let busy = process.env.WEAVA_SITE_ID === 'busy', paused = process.env.WEAVA_VALIDATION === '1';
  const server = createServer((req,res)=>{
    res.end(JSON.stringify({nonce:process.env.WEAVA_RUN_NONCE,paused,attempt}));
    if(req.url==='/crash') setTimeout(()=>process.exit(8),20);
  });
  server.listen(Number(process.env.PORT),'127.0.0.1');
  process.on('message',m=>{
    if(m.action==='shutdown') return server.close(()=>process.exit(0));
    if(m.action==='drain' && busy){busy=false;process.send({controlId:m.controlId,error:'busy'});return;}
    if(m.action==='resume') paused=false;
    setTimeout(()=>{
      if(m.action==='drain') paused=true;
      process.send({controlId:m.controlId,value:true});
    },m.action==='drain'?100:0);
  });
  process.once('disconnect',()=>process.exit(0));`;

function fixture() {
  const home = join(
    process.env.WEAVA_TEST_OUTPUT ?? 'D:/Tools/cache/weava/tests',
    'supervisor-' + crypto.randomUUID(),
  );
  const program = fixtureProgram(home, server);
  const supervisor = createSiteSupervisor(home, () => {});
  async function register(id: string) {
    const root = join(home, id),
      port = await freePort();
    new Site(root).close();
    atomic(join(root, 'site.json'), { version: 2, id, features: [], port, template: 'blank' });
    atomic(join(root, 'program.json'), selection(home, program));
    atomic(join(root, 'runtime.json'), {
      pid: process.pid,
      status: 'running',
      startedAt: new Date(Date.now() - 86400000).toISOString(),
    });
    updateInstallation(home, (i) => {
      i.sites[id] = { root, autostart: false };
    });
    return {
      root,
      request: async (path = '/__health') =>
        (await fetch('http://127.0.0.1:' + port + path)).json(),
    };
  }
  return { supervisor, register };
}

it('keeps retrying when the first restart dies before readiness', async () => {
  const { supervisor, register } = fixture();
  const { root, request } = await register('blog');
  writeFileSync(join(root, 'fail-second'), '1');
  try {
    await supervisor.start('blog');
    await request('/crash');
    await vi.waitFor(
      () => {
        expect(readFileSync(join(root, 'attempts'), 'utf8')).toBe('3');
        expect(supervisor.status()[0]).toMatchObject({ status: 'running', failures: 2 });
      },
      { timeout: 14000, interval: 150 },
    );
    expect(await request()).toMatchObject({ attempt: 3 });
  } finally {
    await supervisor.shutdown(1500);
  }
}, 20000);

it('bounds retries even when preparation fails and cancels pending retries on stop', async () => {
  const { supervisor } = fixture();
  vi.useFakeTimers();
  try {
    await expect(supervisor.autostart('missing')).rejects.toThrow(/未登记/);
    await vi.advanceTimersByTimeAsync(30000);
    expect(supervisor.status()[0]).toMatchObject({ failures: 5, status: 'failed' });
    await expect(supervisor.autostart('other')).rejects.toThrow();
    await supervisor.stop('other');
    await vi.advanceTimersByTimeAsync(60000);
    expect(supervisor.status()[1]).toMatchObject({ failures: 1, status: 'stopped' });
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it('cancels the entire shutdown when a later site is busy, preserving validation mode and PIDs', async () => {
  const { supervisor, register } = fixture();
  const sites = [];
  try {
    for (const id of ['ready', 'validation', 'busy']) {
      sites.push(await register(id));
      await supervisor.start(id, id === 'validation');
    }
    const before = supervisor.status();
    await expect(supervisor.shutdown(1500)).rejects.toThrow('busy');
    expect(supervisor.status()).toEqual(before);
    expect(await Promise.all(sites.map((s) => s.request()))).toMatchObject([
      { paused: false },
      { paused: true },
      { paused: false },
    ]);
  } finally {
    await supervisor.shutdown(1500);
  }
  expect(supervisor.status().every((s) => s.status === 'stopped')).toBe(true);
}, 20000);
