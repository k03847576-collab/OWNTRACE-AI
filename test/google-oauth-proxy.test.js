import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'owntrace-oauth-test-'));
const fixturePath = path.join(temporaryRoot, 'fixture.json');
fs.writeFileSync(fixturePath, JSON.stringify({ users: [], organizations: [], assets: [], reports: [], claims: [], notifications: [], audits: [], handover: [], passwordResets: [], oauthExchanges: [], messages: [], matchVerifications: [] }));

process.env.OWNTRACE_SKIP_ENV_FILE = 'true';
process.env.DATA_FILE = fixturePath;
process.env.DEMO_MODE = 'true';
process.env.PERSISTENCE_MODE = 'json';

const { app } = await import('../server/index.js');
const server = app.listen(0);
await new Promise((resolve) => server.once('listening', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(temporaryRoot, { recursive: true, force: true });
});

test('Express app configures trust proxy for reverse-proxy deployment (Render)', () => {
  const trustProxy = app.get('trust proxy');
  assert.equal(Boolean(trustProxy), true, 'trust proxy must be enabled for Render SSL termination');
});

test('Google OAuth config route exists and responds with variable status map', async () => {
  const res = await fetch(`${origin}/api/auth/google/config`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.ok(typeof body.enabled === 'boolean');
  assert.ok(typeof body.variables === 'object');
  assert.ok('GOOGLE_CLIENT_ID' in body.variables);
  assert.ok('GOOGLE_CLIENT_SECRET' in body.variables);
  assert.ok('GOOGLE_REDIRECT_URI' in body.variables);
  assert.ok('APP_BASE_URL' in body.variables);
});
