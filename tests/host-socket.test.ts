import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { beforeEach, expect, it, vi } from 'vitest';
import { listenUnixSocket } from '../packages/manager/src/host-socket.ts';

const io = vi.hoisted(() => ({
  stat: vi.fn(),
  unlink: vi.fn(),
  connect: vi.fn(),
}));
vi.mock('node:fs', async (original) => ({
  ...(await original<typeof import('node:fs')>()),
  lstatSync: io.stat,
  unlinkSync: io.unlink,
}));
vi.mock('node:net', () => ({ createConnection: io.connect }));

const root = process.env.WEAVA_TEST_OUTPUT ?? '.runs';
mkdirSync(root, { recursive: true });
const home = mkdtempSync(join(root, 'host-'));
const path = join(home, 'host.sock');
const socket = { isSocket: () => true, dev: 1n, ino: 2n, ctimeNs: 3n };
const failure = (code: string) => Object.assign(new Error(code), { code });
const busy = failure('EADDRINUSE');
const bind = vi.fn<() => Promise<void>>();

function probe(error?: string) {
  const client = Object.assign(new EventEmitter(), { destroy: vi.fn() });
  queueMicrotask(() => (error ? client.emit('error', failure(error)) : client.emit('connect')));
  return client;
}

beforeEach(() => {
  vi.resetAllMocks();
  io.stat.mockReturnValue(socket);
  io.connect.mockImplementation(() => probe('ECONNREFUSED'));
  bind.mockRejectedValueOnce(busy).mockResolvedValue(undefined);
});

it('holds the installation lock through recovery and binds again only once', async () => {
  const other = new DatabaseSync(join(home, 'installation.access.sqlite'));
  try {
    bind.mockImplementationOnce(async () => {
      expect(() => other.exec('BEGIN IMMEDIATE')).toThrow(/locked/);
      expect(io.unlink).toHaveBeenCalledExactlyOnceWith(path);
      throw busy;
    });
    await expect(listenUnixSocket(path, bind)).rejects.toBe(busy);
    expect(bind).toHaveBeenCalledTimes(2);
    other.exec('BEGIN IMMEDIATE');
  } finally {
    other.close();
  }
});

it('reclaims a refused socket and starts successfully', async () => {
  await listenUnixSocket(path, bind);
  expect(io.connect).toHaveBeenCalledExactlyOnceWith(path);
  expect(io.unlink).toHaveBeenCalledExactlyOnceWith(path);
  expect(bind).toHaveBeenCalledTimes(2);
});

it.each([undefined, 'EACCES', 'ETIMEDOUT'])(
  'preserves a live or uncertain endpoint (%s)',
  async (code) => {
    io.connect.mockImplementation(() => probe(code));
    await expect(listenUnixSocket(path, bind)).rejects.toMatchObject({
      code: code ?? 'EADDRINUSE',
    });
    expect(io.unlink).not.toHaveBeenCalled();
    expect(bind).toHaveBeenCalledTimes(1);
  },
);

it('never follows a link or removes a non-socket', async () => {
  io.stat.mockReturnValue({ isSocket: () => false });
  await expect(listenUnixSocket(path, bind)).rejects.toBe(busy);
  expect(io.connect).not.toHaveBeenCalled();
  expect(io.unlink).not.toHaveBeenCalled();
});

it('leaves a socket replaced during the probe untouched', async () => {
  io.stat.mockReturnValueOnce(socket).mockReturnValue({ ...socket, ino: 4n });
  await expect(listenUnixSocket(path, bind)).rejects.toBe(busy);
  expect(io.unlink).not.toHaveBeenCalled();
});

it('starts the real manager after a crash and closes its endpoint on SIGTERM', () => {
  const installation = mkdtempSync(join(root, 'restart-'));
  const endpoint = join(installation, 'host.sock');
  writeFileSync(
    join(installation, 'installation.json'),
    JSON.stringify({
      version: 1,
      id: 'test',
      node: process.execPath,
      sitesRoot: installation,
      backupRoot: installation,
      programs: {},
      sites: {},
    }),
  );
  const run = (code: string) =>
    spawnSync(
      process.execPath,
      [
        '--import',
        'tsx',
        '--input-type=module',
        '-e',
        `
      import { serveHost, requestHost } from './packages/manager/src/host.ts';
      const home = process.argv[1];
      await serveHost(home);
      if ((await requestHost(home, 'status')).pid !== process.pid) throw Error('Wrong manager');
      ${code}
    `,
        installation,
      ],
      { windowsHide: true, timeout: 8000, killSignal: 'SIGKILL', encoding: 'utf8' },
    );
  if (process.platform === 'win32') {
    const crash = run('process.exit(9)');
    expect(crash.status, crash.stderr).toBe(9);
  } else {
    const crash = run('process.kill(process.pid, "SIGKILL")');
    expect(crash.signal, crash.stderr).toBe('SIGKILL');
    expect(existsSync(endpoint)).toBe(true);
  }
  const restart = run(
    process.platform === 'win32'
      ? 'process.emit("SIGTERM", "SIGTERM")'
      : 'process.kill(process.pid, "SIGTERM")',
  );
  expect(restart.status, restart.stderr).toBe(0);
  expect(existsSync(endpoint)).toBe(false);
});
