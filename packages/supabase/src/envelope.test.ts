import { describe, expect, it } from 'vitest';
import { decodeBase64, encodeBase64, parseEnvelope, toEnvelope } from './envelope';

describe('base64', () => {
  it('round-trips every byte value', () => {
    const bytes = new Uint8Array(256).map((_, i) => i);
    const text = encodeBase64(bytes);
    expect(text).toMatch(/^[A-Za-z0-9+/]+=*$/);
    expect(decodeBase64(text)).toEqual(bytes);
  });

  it('round-trips an empty and a large array', () => {
    expect(decodeBase64(encodeBase64(new Uint8Array()))).toEqual(new Uint8Array());
    const large = new Uint8Array(100_000).map((_, i) => (i * 31) & 0xff);
    expect(decodeBase64(encodeBase64(large))).toEqual(large);
  });
});

describe('envelope', () => {
  it('puts strings in `text` and bytes in base64 `bytes`', () => {
    expect(toEnvelope('a', 'hello')).toEqual({ from: 'a', text: 'hello' });
    expect(toEnvelope('s', new Uint8Array([1, 2, 255]), 'a')).toEqual({ from: 's', to: 'a', bytes: 'AQL/' });
  });

  it('parses valid envelopes back into WireData', () => {
    expect(parseEnvelope({ from: 'a', text: 'hi' })).toEqual({ from: 'a', data: 'hi' });
    expect(parseEnvelope({ from: 's', to: 'a', bytes: 'AQL/' })).toEqual({
      from: 's',
      to: 'a',
      data: new Uint8Array([1, 2, 255]),
    });
  });

  it.each([
    ['null', null],
    ['a string', 'x'],
    ['no from', { text: 'x' }],
    ['empty from', { from: '', text: 'x' }],
    ['non-string to', { from: 'a', to: 1, text: 'x' }],
    ['no data', { from: 'a' }],
    ['both text and bytes', { from: 'a', text: 'x', bytes: 'AA==' }],
    ['non-string text', { from: 'a', text: 5 }],
    ['invalid base64', { from: 'a', bytes: '***' }],
  ])('rejects %s', (_, payload) => {
    expect(parseEnvelope(payload)).toBeUndefined();
  });
});
