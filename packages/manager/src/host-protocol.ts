import { once } from 'node:events';
import { createServer, createConnection } from 'node:net';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { listenUnixSocket } from './host-socket.ts';
import { hash } from './state.ts';
export function pipeName(home: string) {
  return process.platform === 'win32'
    ? '\\\\.\\pipe\\weava-' + hash(home.toLowerCase()).slice(0, 24)
    : join(home, 'host.sock');
}
function secret(home: string) {
  return readFileSync(join(home, 'control-token'), 'utf8');
}
export async function requestHost(home: string, action: string, args: any = {}): Promise<any> {
  return new Promise((resolve, reject) => {
    const socket = createConnection(pipeName(home)).setEncoding('utf8');
    let data = '';
    const timer = setTimeout(
      () => {
        socket.destroy();
        reject(new Error('托管操作超时，请查看 host status 和日志。'));
      },
      (args.timeoutMs ?? 300000) + 65000,
    );
    socket.on('connect', () =>
      socket.write(JSON.stringify({ action, args, token: secret(home) }) + '\n'),
    );
    socket.on('data', (b) => {
      data += b;
      if (data.includes('\n')) {
        clearTimeout(timer);
        socket.end();
        try {
          const result = JSON.parse(data.split('\n')[0]);
          if (result.error) reject(new Error(result.error));
          else resolve(result.value);
        } catch (e) {
          reject(e);
        }
      }
    });
    socket.once('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    socket.once('end', () => {
      clearTimeout(timer);
      if (!data) reject(new Error('托管进程未返回结果。'));
    });
  });
}

/** Serialize mutations, but let status queries observe a pending startup or drain. */
export async function listenHost(
  home: string,
  dispatch: (action: string, args: any) => Promise<unknown>,
) {
  let mutation: Promise<unknown> = Promise.resolve();
  const server = createServer((socket) => {
    let data = '';
    let received = false;
    socket.setEncoding('utf8');
    socket.on('error', () => socket.destroy());
    socket.setTimeout(370000, () => socket.destroy());
    socket.on('data', (bytes) => {
      if (received) return;
      data += bytes;
      if (data.length > 1024 * 1024) {
        socket.destroy();
        return;
      }
      const index = data.indexOf('\n');
      if (index < 0) return;
      received = true;
      let message: { token?: string; action: string; args?: unknown };
      try {
        message = JSON.parse(data.slice(0, index));
      } catch {
        socket.end(JSON.stringify({ error: '托管请求不是有效 JSON。' }) + '\n');
        return;
      }
      const handle = async () => {
        if (message?.token !== secret(home)) throw new Error('本机托管凭据无效。');
        return dispatch(message.action, message.args ?? {});
      };
      const result =
        message?.action === 'status' ? handle() : (mutation = mutation.catch(() => {}).then(handle));
      void result.then(
        (value) => socket.end(JSON.stringify({ value }) + '\n'),
        (error) => socket.end(JSON.stringify({ error: error.message }) + '\n'),
      );
    });
  });
  const path = pipeName(home);
  const bind = async () => {
    // A Windows startup task and the interactive CLI have different logon tokens.
    // Authenticate requests with the installation token.
    server.listen({ path, readableAll: true, writableAll: true });
    await once(server, 'listening');
  };
  if (process.platform === 'win32') await bind();
  else await listenUnixSocket(path, bind);
  return server;
}
