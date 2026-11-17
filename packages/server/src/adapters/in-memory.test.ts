import { describe, expect, it } from 'vitest';
import type { ServerConnection, TransportStatus, WireData } from '@mpu-movil/core';
import { InMemoryTransportHub } from './in-memory';

describe('InMemoryTransportHub', () => {
  it('links client sends to the server connection and reports status', async () => {
    const hub = new InMemoryTransportHub();
    const conns: ServerConnection[] = [];
    hub.server.onConnection((c) => conns.push(c));
    await hub.server.listen();

    const client = hub.createClientTransport();
    const statuses: TransportStatus[] = [];
    client.onStatus((s) => statuses.push(s));
    await client.connect();
    expect(statuses).toEqual(['connecting', 'open']);
    expect(conns).toHaveLength(1);

    const got: WireData[] = [];
    conns[0]!.onMessage((d) => got.push(d));
    client.send('hello');
    client.send(new Uint8Array([1, 2]));
    expect(got).toEqual(['hello', new Uint8Array([1, 2])]);
  });

  it('notifies the server when the client closes and drops later sends', async () => {
    const hub = new InMemoryTransportHub();
    let closed = 0;
    const got: WireData[] = [];
    hub.server.onConnection((c) => {
      c.onClose(() => closed++);
      c.onMessage((d) => got.push(d));
    });
    await hub.server.listen();
    const client = hub.createClientTransport();
    await client.connect();
    client.close();
    client.send('late');
    expect(closed).toBe(1);
    expect(got).toEqual([]);
  });

  it('gives each client its own connection id', async () => {
    const hub = new InMemoryTransportHub();
    const ids: string[] = [];
    hub.server.onConnection((c) => ids.push(c.id));
    await hub.server.listen();
    await hub.createClientTransport().connect();
    await hub.createClientTransport().connect();
    expect(new Set(ids).size).toBe(2);
  });

  it('rejects connect() while the server is not listening', async () => {
    const hub = new InMemoryTransportHub();
    const client = hub.createClientTransport();
    const statuses: TransportStatus[] = [];
    client.onStatus((s) => statuses.push(s));
    await expect(client.connect()).rejects.toThrow(/not listening/);
    expect(statuses.at(-1)).toBe('error');
  });

  it('closes all connections when the server closes', async () => {
    const hub = new InMemoryTransportHub();
    let closed = 0;
    hub.server.onConnection((c) => c.onClose(() => closed++));
    await hub.server.listen();
    const client = hub.createClientTransport();
    const statuses: TransportStatus[] = [];
    client.onStatus((s) => statuses.push(s));
    await client.connect();
    await hub.server.close();
    expect(closed).toBe(1);
    expect(statuses.at(-1)).toBe('closed');
  });

  it('delivers server sends to the client and drops them once the client closed', async () => {
    const hub = new InMemoryTransportHub();
    const conns: ServerConnection[] = [];
    hub.server.onConnection((c) => conns.push(c));
    await hub.server.listen();
    const client = hub.createClientTransport();
    const got: WireData[] = [];
    client.onMessage((d) => got.push(d));
    await client.connect();
    conns[0]!.send('to-client');
    conns[0]!.send(new Uint8Array([9]));
    client.close();
    conns[0]!.send('after-close');
    expect(got).toEqual(['to-client', new Uint8Array([9])]);
  });

  it('delivers data sent from an open listener', async () => {
    const hub = new InMemoryTransportHub();
    const got: WireData[] = [];
    hub.server.onConnection((c) => c.onMessage((d) => got.push(d)));
    await hub.server.listen();
    const client = hub.createClientTransport();
    client.onStatus((s) => {
      if (s === 'open') client.send('hello');
    });
    await client.connect();
    expect(got).toEqual(['hello']);
  });
});
