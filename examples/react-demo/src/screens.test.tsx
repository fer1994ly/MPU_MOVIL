import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { JsonCodec, VIEWER_PROTOCOL_VERSION, encodeViewerMessage } from '@mpu-movil/core';
import { FakeClientTransport, FakeSensorProvider } from '../../../packages/client/src/testing/fakes';
import { PhoneScreen } from './PhoneScreen';
import { ViewerScreen } from './ViewerScreen';

afterEach(cleanup);

const pose = (deviceId: string, yaw: number) =>
  encodeViewerMessage({
    v: VIEWER_PROTOCOL_VERSION,
    type: 'pose',
    deviceId,
    seq: 1,
    t: 10,
    q: [0, 0, Math.sin((yaw * Math.PI) / 360), Math.cos((yaw * Math.PI) / 360)],
    euler: { yaw, pitch: 0, roll: 0 },
  });

describe('ViewerScreen (PC)', () => {
  it('shows the phone QR codes and waits for a phone', () => {
    render(<ViewerScreen connection={{ transport: new FakeClientTransport() }} phoneUrls={['https://10.0.0.2:5174/']} />);
    expect(screen.getByText(/Waiting for a phone/)).toBeTruthy();
    expect(screen.getByText('https://10.0.0.2:5174/')).toBeTruthy();
  });

  it('renders one cube and readout per relayed device, and removes it on disconnect', async () => {
    const transport = new FakeClientTransport();
    render(<ViewerScreen connection={{ transport }} phoneUrls={[]} />);
    await waitFor(() => expect(transport.sent.length).toBe(1)); // subscribed
    act(() => {
      transport.receive(pose('phone-a', 90));
      transport.receive(pose('phone-b', -30));
    });
    await waitFor(() => expect(screen.getAllByTestId('device')).toHaveLength(2));
    const a = screen.getAllByTestId('device').find((el) => el.dataset.deviceId === 'phone-a')!;
    expect(a.textContent).toMatch(/yaw\s+90\.0/);
    expect(a.dataset.quaternion!.split(',').map(Number)[3]).toBeCloseTo(Math.SQRT1_2, 6);
    act(() => transport.receive(encodeViewerMessage({ v: VIEWER_PROTOCOL_VERSION, type: 'disconnect', deviceId: 'phone-a' })));
    await waitFor(() => expect(screen.getAllByTestId('device')).toHaveLength(1));
  });
});

describe('PhoneScreen (mobile)', () => {
  it('starts streaming on tap, shows the local pose and enables Calibrate', async () => {
    const transport = new FakeClientTransport();
    const provider = new FakeSensorProvider();
    render(<PhoneScreen tracker={{ transport, provider, deviceId: 'phone-1', sendRateHz: 1000 }} />);
    const calibrate = screen.getByRole('button', { name: 'Calibrate' }) as HTMLButtonElement;
    expect(calibrate.disabled).toBe(true);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    });
    act(() => {
      for (let i = 0; i < 5; i++) provider.push({ t: i * 10, gyro: { x: 0, y: 0, z: 0 }, accel: { x: 0, y: 0, z: 9.80665 } });
    });
    await waitFor(() => expect(screen.getByTestId('readout').textContent).toMatch(/yaw/));
    expect(calibrate.disabled).toBe(false);
    expect(screen.getByText(/Connection: open/)).toBeTruthy();
    expect(new JsonCodec().decode(transport.sent[0] as string).deviceId).toBe('phone-1');
  });

  it('explains a denied sensor permission', async () => {
    const provider = new FakeSensorProvider();
    provider.permission = false;
    render(<PhoneScreen tracker={{ transport: new FakeClientTransport(), provider }} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    });
    await waitFor(() => expect(screen.getByText(/permission denied/i)).toBeTruthy());
  });
});
