import type {
  ClientTransport,
  ImuSample,
  SensorProvider,
  TransportStatus,
  WireData,
} from '@mpu-movil/core';

/** Test double: a sensor provider driven by `push()`. Not part of the public API. */
export class FakeSensorProvider implements SensorProvider {
  permission = true;
  started = false;
  private readonly callbacks = new Set<(sample: ImuSample) => void>();

  async requestPermission(): Promise<boolean> {
    return this.permission;
  }
  async start(): Promise<void> {
    this.started = true;
  }
  stop(): void {
    this.started = false;
  }
  onSample(callback: (sample: ImuSample) => void): () => void {
    this.callbacks.add(callback);
    return () => {
      this.callbacks.delete(callback);
    };
  }
  push(sample: ImuSample): void {
    for (const cb of [...this.callbacks]) cb(sample);
  }
}

/** Test double: records everything sent and lets the test drive status changes. */
export class FakeClientTransport implements ClientTransport {
  readonly sent: WireData[] = [];
  status: TransportStatus = 'closed';
  connectCalls = 0;
  closeCalls = 0;
  private readonly callbacks = new Set<(status: TransportStatus) => void>();
  private readonly messageCbs = new Set<(data: WireData) => void>();

  async connect(): Promise<void> {
    this.connectCalls++;
    this.setStatus('open');
  }
  send(data: WireData): void {
    this.sent.push(data);
  }
  close(): void {
    this.closeCalls++;
    this.setStatus('closed');
  }
  onStatus(callback: (status: TransportStatus) => void): () => void {
    this.callbacks.add(callback);
    return () => {
      this.callbacks.delete(callback);
    };
  }
  onMessage(callback: (data: WireData) => void): () => void {
    this.messageCbs.add(callback);
    return () => {
      this.messageCbs.delete(callback);
    };
  }
  /** Test helper: simulates data arriving from the server. */
  receive(data: WireData): void {
    for (const cb of [...this.messageCbs]) cb(data);
  }
  setStatus(status: TransportStatus): void {
    this.status = status;
    for (const cb of [...this.callbacks]) cb(status);
  }
}
