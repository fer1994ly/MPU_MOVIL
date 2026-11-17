import { describe, expect, it } from 'vitest';
import {
  JsonCodec,
  VIEWER_PROTOCOL_VERSION,
  decodeViewerMessage,
  encodeViewerMessage,
  type TransportStatus,
  type ViewerPoseMessage,
} from '@mpu-movil/core';
import { FakeClientTransport } from '../testing/fakes';
import { PoseViewer, type ViewerPose } from './pose-viewer';

const poseMessage = (deviceId: string, seq: number, yaw = 0): ViewerPoseMessage => ({
  v: VIEWER_PROTOCOL_VERSION,
  type: 'pose',
  deviceId,
  seq,
  t: seq * 10,
  q: [0, 0, 0.5, Math.sqrt(0.75)],
  euler: { yaw, pitch: 1, roll: 2 },
});

async function setup() {
  const transport = new FakeClientTransport();
  const viewer = new PoseViewer({ transport });
  const poses: ViewerPose[] = [];
  const errors: unknown[] = [];
  viewer.on('pose', (p) => poses.push(p));
  viewer.on('error', (e) => errors.push(e));
  await viewer.start();
  return { transport, viewer, poses, errors };
}

describe('PoseViewer', () => {
  it('subscribes when the transport opens, and again after every reconnect', async () => {
    const { transport } = await setup();
    const subscribe = { v: VIEWER_PROTOCOL_VERSION, type: 'subscribe' };
    expect(transport.sent.map((d) => decodeViewerMessage(d))).toEqual([subscribe]);
    transport.setStatus('closed');
    transport.setStatus('open');
    expect(transport.sent.map((d) => decodeViewerMessage(d))).toEqual([subscribe, subscribe]);
  });

  it('emits poses with a quaternion and Euler degrees, and keeps the latest per device', async () => {
    const { transport, viewer, poses } = await setup();
    transport.receive(encodeViewerMessage(poseMessage('a', 0, 10)));
    transport.receive(encodeViewerMessage(poseMessage('b', 0, 20)));
    transport.receive(encodeViewerMessage(poseMessage('a', 1, 30)));
    expect(poses).toHaveLength(3);
    expect(poses[0]).toEqual({
      deviceId: 'a',
      seq: 0,
      t: 0,
      orientation: { x: 0, y: 0, z: 0.5, w: Math.sqrt(0.75) },
      euler: { yaw: 10, pitch: 1, roll: 2 },
    });
    expect(viewer.devices().map((p) => [p.deviceId, p.euler.yaw])).toEqual([
      ['a', 30],
      ['b', 20],
    ]);
    expect(viewer.getDevice('a')?.seq).toBe(1);
  });

  it('forgets a device on disconnect and emits the event', async () => {
    const { transport, viewer } = await setup();
    const gone: string[] = [];
    viewer.on('disconnect', (id) => gone.push(id));
    transport.receive(encodeViewerMessage(poseMessage('a', 0)));
    transport.receive(encodeViewerMessage({ v: VIEWER_PROTOCOL_VERSION, type: 'disconnect', deviceId: 'a' }));
    expect(gone).toEqual(['a']);
    expect(viewer.devices()).toEqual([]);
  });

  it('reports malformed or unexpected data as errors without emitting poses', async () => {
    const { transport, poses, errors } = await setup();
    transport.receive('{nope');
    transport.receive(new JsonCodec().encode({ v: 2, deviceId: 'd', seq: 0, t: 0, q: [0, 0, 0, 1] }));
    transport.receive(encodeViewerMessage({ v: VIEWER_PROTOCOL_VERSION, type: 'subscribe' }));
    expect(poses).toEqual([]);
    expect(errors).toHaveLength(3);
  });

  it('forwards transport status and stops cleanly', async () => {
    const { transport, viewer, poses } = await setup();
    const statuses: TransportStatus[] = [];
    viewer.on('status', (s) => statuses.push(s));
    transport.setStatus('connecting');
    viewer.stop();
    expect(transport.closeCalls).toBe(1);
    transport.receive(encodeViewerMessage(poseMessage('a', 0)));
    transport.setStatus('open');
    expect(poses).toEqual([]);
    expect(statuses).toEqual(['connecting', 'closed']);
  });

  it('isolates listener exceptions into the error event', async () => {
    const { transport, viewer, errors } = await setup();
    viewer.on('pose', () => {
      throw new Error('boom');
    });
    transport.receive(encodeViewerMessage(poseMessage('a', 0)));
    expect(errors).toHaveLength(1);
  });

  it('forgets every device when the transport drops, since disconnects during the outage are never seen', async () => {
    const { transport, viewer } = await setup();
    const gone: string[] = [];
    viewer.on('disconnect', (id) => gone.push(id));
    transport.receive(encodeViewerMessage(poseMessage('a', 0)));
    transport.receive(encodeViewerMessage(poseMessage('b', 0)));
    transport.setStatus('closed');
    expect(viewer.devices()).toEqual([]);
    expect(gone).toEqual(['a', 'b']);
  });

  it('can start again after a failed connect', async () => {
    const transport = new FakeClientTransport();
    let fail = true;
    const connect = transport.connect.bind(transport);
    transport.connect = async () => {
      if (fail) throw new Error('offline');
      return connect();
    };
    const viewer = new PoseViewer({ transport });
    await expect(viewer.start()).rejects.toThrow('offline');
    fail = false;
    await viewer.start();
    expect(transport.sent).toHaveLength(1);
  });
});
