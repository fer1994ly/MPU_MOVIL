#!/usr/bin/env node
// Prints `SUPABASE_URL=...` and `SUPABASE_ANON_KEY=...` for the local Supabase started with
// `npm run supabase:start`. The anon key is signed with the JWT secret of the running local
// Realtime container, so it only works against this machine's local stack.
import { createHmac } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const container = process.env.SUPABASE_REALTIME_CONTAINER ?? 'supabase_realtime_MPU_movil';
const env = execFileSync('docker', ['inspect', container, '--format', '{{range .Config.Env}}{{println .}}{{end}}'], {
  encoding: 'utf8',
});
const secret = env
  .split('\n')
  .find((line) => line.startsWith('API_JWT_SECRET='))
  ?.slice('API_JWT_SECRET='.length);
if (!secret) throw new Error(`API_JWT_SECRET not found in ${container}; is local Supabase running?`);

const b64url = (data) => Buffer.from(data).toString('base64url');
const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
const now = Math.floor(Date.now() / 1000);
const payload = b64url(JSON.stringify({ iss: 'supabase-demo', role: 'anon', iat: now, exp: now + 7 * 24 * 3600 }));
const signature = createHmac('sha256', secret).update(`${header}.${payload}`).digest('base64url');

console.log(`SUPABASE_URL=${process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321'}`);
console.log(`SUPABASE_ANON_KEY=${header}.${payload}.${signature}`);
