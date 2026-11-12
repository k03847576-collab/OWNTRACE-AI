import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  validateLocationWithGeocoding,
  LOCATION_VALIDATION_MESSAGES,
  LOCATION_ERROR_CODES,
} from '../server/services/location-validator.js';
import { signUserToken } from '../server/services/auth-tokens.js';

process.env.OWNTRACE_SKIP_ENV_FILE = 'true';
process.env.PERSISTENCE_MODE = 'json';
process.env.DEMO_MODE = 'true';
process.env.AI_PROVIDER = 'mock';

const { app, jwtSecret } = await import('../server/index.js');

test('TEST 1: Location: Bengaluru -> Valid (resolves to genuine city)', async () => {
  const result = await validateLocationWithGeocoding('Bengaluru');
  assert.equal(result.status, 'VALID');
  assert.equal(result.valid, true);
  assert.equal(result.message, LOCATION_VALIDATION_MESSAGES.VALID);
  assert.ok(result.resolvedPlace?.toLowerCase().includes('bengaluru'));
});

test('TEST 2: Location: Pune -> Valid (resolves to genuine city)', async () => {
  const result = await validateLocationWithGeocoding('Pune');
  assert.equal(result.status, 'VALID');
  assert.equal(result.valid, true);
  assert.equal(result.message, LOCATION_VALIDATION_MESSAGES.VALID);
  assert.ok(result.resolvedPlace?.toLowerCase().includes('pune'));
});

test('TEST 3: Location: wertyuikjhg -> Invalid (gibberish/unidentifiable place)', async () => {
  const result = await validateLocationWithGeocoding('wertyuikjhg');
  assert.equal(result.status, 'INVALID');
  assert.equal(result.valid, false);
  assert.equal(result.message, LOCATION_VALIDATION_MESSAGES.INVALID);
  assert.equal(result.code, LOCATION_ERROR_CODES.UNRESOLVED);
});

test('TEST 4: Location: qwerty12345 -> Invalid (gibberish/unidentifiable place)', async () => {
  const result = await validateLocationWithGeocoding('qwerty12345');
  assert.equal(result.status, 'INVALID');
  assert.equal(result.valid, false);
  assert.equal(result.message, LOCATION_VALIDATION_MESSAGES.INVALID);
  assert.equal(result.code, LOCATION_ERROR_CODES.UNRESOLVED);
});

test('TEST 5: Location: Library, ABC College, Bengaluru -> Valid (parent place Bengaluru verified)', async () => {
  const result = await validateLocationWithGeocoding('Library, ABC College, Bengaluru');
  assert.equal(result.status, 'VALID');
  assert.equal(result.valid, true);
  assert.equal(result.message, LOCATION_VALIDATION_MESSAGES.VALID);
  assert.equal(result.location, 'Library, ABC College, Bengaluru');
  assert.ok(result.resolvedPlace?.toLowerCase().includes('bengaluru'));
});

test('TEST 6: Location: Computer Lab, XYZ Institute, Pune -> Valid (parent place Pune verified)', async () => {
  const result = await validateLocationWithGeocoding('Computer Lab, XYZ Institute, Pune');
  assert.equal(result.status, 'VALID');
  assert.equal(result.valid, true);
  assert.equal(result.message, LOCATION_VALIDATION_MESSAGES.VALID);
  assert.equal(result.location, 'Computer Lab, XYZ Institute, Pune');
  assert.ok(result.resolvedPlace?.toLowerCase().includes('pune'));
});

test('TEST 7: Empty location -> Rejected with "Location is required."', async () => {
  const resultEmpty = await validateLocationWithGeocoding('');
  assert.equal(resultEmpty.status, 'INVALID');
  assert.equal(resultEmpty.valid, false);
  assert.equal(resultEmpty.message, LOCATION_VALIDATION_MESSAGES.REQUIRED);
  assert.equal(resultEmpty.code, LOCATION_ERROR_CODES.REQUIRED);

  const resultSpaces = await validateLocationWithGeocoding('    ');
  assert.equal(resultSpaces.status, 'INVALID');
  assert.equal(resultSpaces.valid, false);
  assert.equal(resultSpaces.message, LOCATION_VALIDATION_MESSAGES.REQUIRED);
});

test('TEST 8: Geocoding service unavailable -> Clear service error without marking as valid', async () => {
  const result = await validateLocationWithGeocoding('Some Location', {
    fetcher: async () => {
      throw new Error('Network timeout');
    },
  });
  assert.equal(result.status, 'ERROR');
  assert.equal(result.valid, false);
  assert.equal(result.message, LOCATION_VALIDATION_MESSAGES.SERVICE_UNAVAILABLE);
  assert.equal(result.code, LOCATION_ERROR_CODES.SERVICE_UNAVAILABLE);
});

test('TEST 9: Direct backend API submission with invalid location -> Rejected with HTTP 400', async () => {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const token = signUserToken(
      { id: 'demo-user', role: 'user', email: 'demo@owntrace.local', tokenVersion: 0 },
      jwtSecret
    );

    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

    const uniqueNonce = `test-nonce-${Date.now()}`;
    const form = new FormData();
    form.append('type', 'lost');
    form.append('category', 'Electronics');
    form.append('item', 'Smartphone');
    form.append('color', 'Black');
    form.append('location', 'wertyuikjhg'); // Invalid location!
    form.append('description', `Dropped near the charging table ${uniqueNonce}.`);
    form.append('date', today);

    const res = await fetch(`${baseUrl}/api/reports`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });

    assert.equal(res.status, 400);
    const data = await res.json();
    assert.equal(data.error, LOCATION_VALIDATION_MESSAGES.INVALID);
    assert.equal(data.locationValidation?.status, 'INVALID');

    // Confirm no report was saved
    const listRes = await fetch(`${baseUrl}/api/reports`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const listData = await listRes.json();
    const leaked = listData.reports.some((r) => r.description?.includes(uniqueNonce));
    assert.equal(leaked, false, 'Invalid location report must not be saved');
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('TEST 10: Valid Lost and Found reports -> Both submit successfully (HTTP 201)', async () => {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const token = signUserToken(
      { id: 'demo-user', role: 'user', email: 'demo@owntrace.local', tokenVersion: 0 },
      jwtSecret
    );

    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

    // 1. Submit Lost Report with location 'Library, ABC College, Bengaluru'
    const lostForm = new FormData();
    lostForm.append('type', 'lost');
    lostForm.append('category', 'Books');
    lostForm.append('item', 'Textbook');
    lostForm.append('color', 'Blue');
    lostForm.append('location', 'Library, ABC College, Bengaluru');
    lostForm.append('description', 'Left my textbook on the reading desk.');
    lostForm.append('date', today);

    const lostRes = await fetch(`${baseUrl}/api/reports`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: lostForm,
    });

    assert.equal(lostRes.status, 201);
    const lostData = await lostRes.json();
    assert.equal(lostData.report.location, 'Library, ABC College, Bengaluru');
    assert.equal(lostData.report.type, 'lost');

    // 2. Submit Found Report with location 'Pune'
    const foundForm = new FormData();
    foundForm.append('type', 'found');
    foundForm.append('category', 'Accessories');
    foundForm.append('item', 'Wristwatch');
    foundForm.append('color', 'Silver');
    foundForm.append('location', 'Pune');
    foundForm.append('description', 'Found a silver wristwatch near the station.');
    foundForm.append('date', today);
    foundForm.append('custody', 'With finder');

    const foundRes = await fetch(`${baseUrl}/api/reports`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: foundForm,
    });

    assert.equal(foundRes.status, 201);
    const foundData = await foundRes.json();
    assert.equal(foundData.report.location, 'Pune');
    assert.equal(foundData.report.type, 'found');
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
});
