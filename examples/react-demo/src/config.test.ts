import { describe, expect, it } from 'vitest';
import { phoneUrl, readConfig, wsUrl } from './config';

const loc = (href: string) => new URL(href);

describe('readConfig', () => {
  it('makes the host machine the viewer and any other host the phone, on the ws backend by default', () => {
    expect(readConfig(loc('https://localhost:5174/'), {})).toEqual({ role: 'viewer', backend: 'ws', room: 'demo' });
    expect(readConfig(loc('https://192.168.1.20:5174/'), {})).toEqual({ role: 'phone', backend: 'ws', room: 'demo' });
  });

  it('honours role, backend and room from the query string over env defaults', () => {
    const env = { VITE_BACKEND: 'supabase', VITE_ROOM: 'lab' };
    expect(readConfig(loc('https://localhost:5174/'), env)).toMatchObject({ backend: 'supabase', room: 'lab' });
    expect(readConfig(loc('https://localhost:5174/?role=phone&backend=ws&room=r2'), env)).toEqual({
      role: 'phone',
      backend: 'ws',
      room: 'r2',
    });
  });

  it('ignores unknown role and backend values', () => {
    expect(readConfig(loc('https://10.0.0.2:5174/?role=boss&backend=carrier-pigeon'), {})).toEqual({
      role: 'phone',
      backend: 'ws',
      room: 'demo',
    });
  });
});

describe('urls', () => {
  it('builds the same-origin pose server URL with wss on https', () => {
    expect(wsUrl(loc('https://localhost:5174/x'))).toBe('wss://localhost:5174/pose');
    expect(wsUrl(loc('http://localhost:5174/'))).toBe('ws://localhost:5174/pose');
  });

  it('builds the phone URL for a LAN address, carrying backend and room', () => {
    expect(phoneUrl(loc('https://localhost:5174/'), '192.168.1.20', { backend: 'supabase', room: 'lab' })).toBe(
      'https://192.168.1.20:5174/?role=phone&backend=supabase&room=lab',
    );
  });
});
