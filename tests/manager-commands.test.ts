import { Command } from 'commander';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { managerContext } from '../packages/manager/src/commands/context.ts';
import { registerSiteCommands } from '../packages/manager/src/commands/site.ts';
import { transitionSite } from '../packages/manager/src/site-transition.ts';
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
