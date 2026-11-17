export type Role = 'phone' | 'viewer';
export type Backend = 'ws' | 'supabase';

export interface DemoConfig {
  role: Role;
  backend: Backend;
  /** Supabase channel name; phones and viewers in the same room see each other. */
  room: string;
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

/** Reads the demo setup from the page URL, falling back to Vite env defaults. */
export function readConfig(loc: URL, env: Record<string, string | undefined>): DemoConfig {
  const q = loc.searchParams;
  const roleParam = q.get('role');
  const role: Role =
    roleParam === 'phone' || roleParam === 'viewer' ? roleParam : LOCAL_HOSTS.has(loc.hostname) ? 'viewer' : 'phone';
  const backendParam = q.get('backend') ?? env.VITE_BACKEND;
  const backend: Backend = backendParam === 'supabase' ? 'supabase' : 'ws';
  const room = q.get('room') || env.VITE_ROOM || 'demo';
  return { role, backend, room };
}

/** Same-origin pose server URL (Vite proxies `/pose` to the Node server). */
export const wsUrl = (loc: URL): string => `${loc.protocol === 'https:' ? 'wss' : 'ws'}://${loc.host}/pose`;

/** URL a phone on the LAN opens to join this viewer's backend and room. */
export function phoneUrl(loc: URL, address: string, config: Pick<DemoConfig, 'backend' | 'room'>): string {
  const port = loc.port ? `:${loc.port}` : '';
  const query = new URLSearchParams({ role: 'phone', backend: config.backend, room: config.room });
  return `${loc.protocol}//${address}${port}/?${query.toString()}`;
}
