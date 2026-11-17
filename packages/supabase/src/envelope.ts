import type { WireData } from '@mpu-movil/core';

/** Broadcast event names on the room channel. */
export const EVENTS = {
  /** Client to server data. */
  toServer: 'c2s',
  /** Server to client data, always addressed with `to`. */
  toClient: 's2c',
  /** Client to server, sent on `close()` so the server drops the connection promptly. */
  bye: 'bye',
} as const;

/** Broadcast payload. Exactly one of `text` or `bytes` (base64) carries the data, except in `bye`. */
export interface Envelope {
  from: string;
  to?: string;
  text?: string;
  bytes?: string;
}

const CHUNK = 0x8000;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

export function encodeBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

/** Throws on input that is not valid base64. */
export function decodeBase64(text: string): Uint8Array {
  if (text.length % 4 !== 0 || !BASE64.test(text)) throw new Error('Invalid base64');
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function toEnvelope(from: string, data: WireData, to?: string): Envelope {
  const envelope: Envelope = { from };
  if (to !== undefined) envelope.to = to;
  if (typeof data === 'string') envelope.text = data;
  else envelope.bytes = encodeBase64(data);
  return envelope;
}

/** A validated envelope with its data already decoded. */
export interface ParsedEnvelope {
  from: string;
  to?: string;
  data: WireData;
}

/** Validates a broadcast payload carrying data. Returns undefined when malformed. */
export function parseEnvelope(payload: unknown): ParsedEnvelope | undefined {
  const from = senderOf(payload);
  if (from === undefined) return undefined;
  const { to, text, bytes } = payload as Envelope;
  if (to !== undefined && typeof to !== 'string') return undefined;
  if ((text === undefined) === (bytes === undefined)) return undefined;
  let data: WireData;
  if (text !== undefined) {
    if (typeof text !== 'string') return undefined;
    data = text;
  } else {
    if (typeof bytes !== 'string') return undefined;
    try {
      data = decodeBase64(bytes);
    } catch {
      return undefined;
    }
  }
  return to === undefined ? { from, data } : { from, to, data };
}

/** The non-empty `from` of a payload, or undefined. */
export function senderOf(payload: unknown): string | undefined {
  if (typeof payload !== 'object' || payload === null) return undefined;
  const from = (payload as { from?: unknown }).from;
  return typeof from === 'string' && from.length > 0 ? from : undefined;
}
