import { Command } from 'commander';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { managerContext } from '../packages/manager/src/commands/context.ts';
import { registerSiteCommands } from '../packages/manager/src/commands/site.ts';
import { transitionSite } from '../packages/manager/src/site-transition.ts';
import {startSite} from '../packages/manager/src/site-service.ts';
import * as hostApi from '../packages/manager/src/host.ts';
import { ensureHost } from '../packages/manager/src/host.ts';
import { saveInstallation } from '../packages/manager/src/state.ts';
import { protectedUpgrade } from '../packages/manager/src/upgrade.ts';

vi.mock('../packages/manager/src/upgrade.ts', () => ({
  protectedUpgrade: vi.fn(async () => ({ verified: true })),
}));
vi.mock('../packages/manager/src/host.ts', async (original) => ({
  ...(await original<any>()),
  ensureHost: vi.fn(async () => ({})),
}));
afterEach(() => vi.clearAllMocks());

it('keeps update flags and extension aliases at the command boundary', async () => {
  const command = new Command().exitOverride(),
    base = managerContext(command);
  const transition = vi.fn<typeof base.transition>(async () => ({}) as any);
  registerSiteCommands({ ...base, transition, output: vi.fn() });
  await command.parseAsync(
    [
      'site',
      'update',
      'blog',
      '--to',
      'next',
      '--check',
      '--refresh-crypto',
      '--refresh-extension',
      'weather,catalog',
    ],
    { from: 'user' },
  );
  expect(transition).toHaveBeenCalledWith('blog', 'next', undefined, undefined, {
    check: true,
    acceptSeo: undefined,
    refreshExtensions: ['weather', 'catalog', 'crypto-blacknico'],
  });
});

it.each(['selected directory', 'adoption directory'])(
  'derives the registered site ID from a %s instead of treating its path as an ID',
  async (mode) => {
    const home = join(
      process.env.WEAVA_TEST_OUTPUT ?? 'D:/Tools/cache/weava/tests',
      'manager-selection-' + crypto.randomUUID(),
    );
    const root = join(home, 'site with spaces');
    mkdirSync(root, { recursive: true });
    writeFileSync(
      join(root, 'site.json'),
      JSON.stringify({ version: 2, id: 'registered', port: 4322, features: [], template: 'blank' }),
    );
    saveInstallation(home, {
      version: 1,
      id: crypto.randomUUID(),
      node: process.execPath,
      sitesRoot: join(home, 'sites'),
      backupRoot: join(home, 'backups'),
      programs: {},
      sites: { registered: { root, autostart: false } },
    });
    await transitionSite(
      home,
      undefined,
      'next',
      mode === 'adoption directory' ? root : undefined,
      undefined,
      { check: true },
      mode === 'selected directory' ? root : 'unrelated-default',
    );
    expect(protectedUpgrade).toHaveBeenCalledWith(home, root, 'registered', 'next', undefined, {
      check: true,
    });
  },
);

it('rejects legacy and unregistered update selectors and conflicting adoption paths before contacting a host', async () => {
  const home=join(process.env.WEAVA_TEST_OUTPUT??'D:/Tools/cache/weava/tests', 'guard-'+crypto.randomUUID());
  const first=join(home,'first'),second=join(home,'second');
  mkdirSync(first,{recursive:true});mkdirSync(second);
  saveInstallation(home,{version:1,id:crypto.randomUUID(),node:process.execPath,sitesRoot:home,backupRoot:join(home,'backups'),programs:{},sites:{old:{root:first,autostart:true}}});
  writeFileSync(join(first,'site.json'),JSON.stringify({version:1}));
  writeFileSync(join(second,'site.json'),JSON.stringify({version:2,id:'other'}));
  for(const key of ['old',second])
    await expect(transitionSite(home,key,'next',undefined,undefined,{check:true})).rejects.toThrow(/site adopt/);
  await expect(transitionSite(home,'old','next',second)).rejects.toThrow(/目录不一致/);
  expect(ensureHost).not.toHaveBeenCalled();
  expect(protectedUpgrade).not.toHaveBeenCalled();
});

it.each(['status','stop'])('clears foreground listeners and propagates %s failure',async failure=>{
  const home=join(process.env.WEAVA_TEST_OUTPUT??'D:/Tools/cache/weava/tests','foreground-'+crypto.randomUUID());
  saveInstallation(home,{version:1,id:crypto.randomUUID(),node:process.execPath,sitesRoot:home,backupRoot:join(home,'backups'),programs:{},sites:{}});
  const before=process.listeners('SIGINT'),spy=vi.spyOn(hostApi,'requestHost').mockImplementation(async(_home,action)=>{
    if(action===failure)throw new Error(action+' unavailable');
    return {sites:[]};
  });
  vi.useFakeTimers();
  try{
    const pending=startSite(home,{id:'site'} as any,true,4567,()=>{});
    const rejection=expect(pending).rejects.toThrow(failure+' unavailable');
    await vi.advanceTimersByTimeAsync(0);
    const interrupt=process.listeners('SIGINT').find(listener=>!before.includes(listener))!;
    expect(interrupt).toBeTypeOf('function');
    if(failure==='stop')interrupt('SIGINT');
    else await vi.advanceTimersByTimeAsync(1001);
    await rejection;
    expect(process.listeners('SIGINT')).toEqual(before);
    expect(vi.getTimerCount()).toBe(0);
  }finally{spy.mockRestore();vi.useRealTimers();}
});
