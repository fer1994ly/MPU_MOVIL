import { createServer } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { ServerConnection, WireData } from '@mpu-movil/core';
import { WsServerTransport } from './ws-server-transport';

const open: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  while (open.length) await open.pop()!();
});

const until = async (cond: () => boolean, ms = 3000) => {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > ms) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 5));
  }
};

async function connect(url: string): Promise<WebSocket> {
  const ws = new WebSocket(url);
  open.push(() => {
    ws.terminate();
  });
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
  });
  return ws;
}

describe('WsServerTransport', () => {
  it('listens on an ephemeral port and exposes it', async () => {
    const t = new WsServerTransport({ port: 0 });
    open.push(() => t.close());
    await t.listen();
    expect(t.port).toBeGreaterThan(0);
  });

  it('delivers text as string and binary as Uint8Array, and reports close', async () => {
    const t = new WsServerTransport({ port: 0 });
    open.push(() => t.close());
    const conns: ServerConnection[] = [];
    const got: WireData[] = [];
    let closed = 0;
    t.onConnection((c) => {
      conns.push(c);
      c.onMessage((d) => got.push(d));
      c.onClose(() => closed++);
    });
    await t.listen();
    const ws = await connect(`ws://127.0.0.1:${t.port}`);
    ws.send('hi');
    ws.send(Buffer.from([9, 8, 7]));
    await until(() => got.length === 2);
    expect(got[0]).toBe('hi');
    expect(got[1]).toBeInstanceOf(Uint8Array);
    expect(Buffer.isBuffer(got[1])).toBe(false);
    expect(Array.from(got[1] as Uint8Array)).toEqual([9, 8, 7]);
    ws.close();
    await until(() => closed === 1);
    expect(conns).toHaveLength(1);
  });

  it('sends text as text frames and bytes as binary frames, and ignores sends after close', async () => {
    const t = new WsServerTransport({ port: 0 });
    open.push(() => t.close());
    const conns: ServerConnection[] = [];
    t.onConnection((c) => conns.push(c));
    await t.listen();
    const ws = await connect(`ws://127.0.0.1:${t.port}`);
    const got: Array<{ data: unknown; isBinary: boolean }> = [];
    ws.on('message', (data, isBinary) => got.push({ data, isBinary }));
    await until(() => conns.length === 1);
    conns[0]!.send('hello');
    conns[0]!.send(new Uint8Array([4, 5]));
    await until(() => got.length === 2);
    expect(got[0]!.isBinary).toBe(false);
    expect(String(got[0]!.data)).toBe('hello');
    expect(got[1]!.isBinary).toBe(true);
    expect(Array.from(got[1]!.data as Buffer)).toEqual([4, 5]);
    let closed = false;
    conns[0]!.onClose(() => (closed = true));
    ws.close();
    await until(() => closed);
    expect(() => conns[0]!.send('late')).not.toThrow();
  });

  it('restricts connections to the configured path', async () => {
    const t = new WsServerTransport({ port: 0, path: '/pose' });
    open.push(() => t.close());
    await t.listen();
    await connect(`ws://127.0.0.1:${t.port}/pose`);
    await expect(connect(`ws://127.0.0.1:${t.port}/other`)).rejects.toBeDefined();
  });

  it('attaches to an existing http server', async () => {
    const server = createServer();
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    open.push(() => new Promise<void>((r) => server.close(() => r())));
    const t = new WsServerTransport({ server, path: '/pose' });
    open.push(() => t.close());
    const got: WireData[] = [];
    t.onConnection((c) => c.onMessage((d) => got.push(d)));
    await t.listen();
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const ws = await connect(`ws://127.0.0.1:${port}/pose`);
    ws.send('x');
    await until(() => got.length === 1);
    expect(got).toEqual(['x']);
  });

  it('close() terminates connected clients', async () => {
    const t = new WsServerTransport({ port: 0 });
    let closed = 0;
    let accepted = 0;
    t.onConnection((c) => {
      accepted++;
      c.onClose(() => closed++);
    });
    await t.listen();
    const ws = await connect(`ws://127.0.0.1:${t.port}`);
    await until(() => accepted === 1); // the client can see 'open' before the server's 'connection'
    const clientClosed = new Promise<void>((r) => ws.once('close', () => r()));
    await t.close();
    await clientClosed;
    await until(() => closed === 1);
  });
});
