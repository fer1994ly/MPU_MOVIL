import { describe, expect, it } from 'vitest';
import { phoneUrls } from './qr';

describe('phoneUrls', () => {
  it('builds one URL per LAN address keeping protocol and port', () => {
    expect(phoneUrls({ protocol: 'https:', port: '5173' }, ['192.168.1.36', '10.0.0.2'])).toEqual([
      'https://192.168.1.36:5173/',
      'https://10.0.0.2:5173/',
    ]);
  });

  it('omits the port when the page uses the default one', () => {
    expect(phoneUrls({ protocol: 'https:', port: '' }, ['192.168.1.36'])).toEqual(['https://192.168.1.36/']);
  });

  it('returns nothing without addresses', () => {
    expect(phoneUrls({ protocol: 'https:', port: '5173' }, [])).toEqual([]);
  });
});
