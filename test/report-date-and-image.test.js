import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

process.env.OWNTRACE_SKIP_ENV_FILE = 'true';
process.env.PERSISTENCE_MODE = 'json';
process.env.DEMO_MODE = 'true';

const { validateReportDate, app } = await import('../server/index.js');

test('validateReportDate validates date constraints for lost and found reports using Asia/Kolkata calendar timezone', () => {
  const fixedNow = new Date('2026-11-10T12:00:00Z');

  // Today is valid for both
  assert.equal(validateReportDate('lost', '2026-11-10', fixedNow), null);
  assert.equal(validateReportDate('found', '2026-11-10', fixedNow), null);

  // 7 days ago is valid for lost
  assert.equal(validateReportDate('lost', '2026-11-03', fixedNow), null);

  // 8 days ago is rejected for lost
  assert.equal(
    validateReportDate('lost', '2026-11-02', fixedNow),
    'For lost items, please select a date from the previous 7 days up to today.'
  );

  // 20 days ago is valid for found
  assert.equal(validateReportDate('found', '2026-10-20', fixedNow), null);

  // Tomorrow is rejected for both
  assert.equal(
    validateReportDate('lost', '2026-11-11', fixedNow),
    'Report date cannot be in the future.'
  );
  assert.equal(
    validateReportDate('found', '2026-11-11', fixedNow),
    'Report date cannot be in the future.'
  );

  // Invalid date format
  assert.equal(
    validateReportDate('lost', 'not-a-date', fixedNow),
    'Date must be in YYYY-MM-DD format.'
  );

  // Non-existent calendar date
  assert.equal(
    validateReportDate('lost', '2026-02-30', fixedNow),
    'Please select a valid calendar date.'
  );

  // Timezone boundary: 19:00 UTC on Nov 10 is 00:30 AM IST on Nov 11
  const lateNightUtc = new Date('2026-11-10T19:00:00Z');
  // Nov 11 is current calendar day in Asia/Kolkata
  assert.equal(validateReportDate('lost', '2026-11-11', lateNightUtc), null);
  assert.equal(validateReportDate('found', '2026-11-11', lateNightUtc), null);
  // Nov 12 is tomorrow in Asia/Kolkata -> rejected
  assert.equal(
    validateReportDate('lost', '2026-11-12', lateNightUtc),
    'Report date cannot be in the future.'
  );
  // Nov 4 is 7 days ago from Nov 11 -> valid
  assert.equal(validateReportDate('lost', '2026-11-04', lateNightUtc), null);
  // Nov 3 is 8 days ago from Nov 11 -> rejected
  assert.equal(
    validateReportDate('lost', '2026-11-03', lateNightUtc),
    'For lost items, please select a date from the previous 7 days up to today.'
  );
});

test('uploads route serves images with correct content type and handles missing files independently of existing files', async () => {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  const uploadsDir = path.resolve('uploads');
  fs.mkdirSync(uploadsDir, { recursive: true });

  const validPng = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6360000002000154a24f9a0000000049454e44ae426082', 'hex');
  const testFileName = `test-synthetic-${crypto.randomUUID()}.png`;
  const testFilePath = path.join(uploadsDir, testFileName);

  const testLegacyName = `test-synthetic-legacy-${crypto.randomUUID()}`;
  const testLegacyPath = path.join(uploadsDir, testLegacyName);

  fs.writeFileSync(testFilePath, validPng);
  fs.writeFileSync(testLegacyPath, validPng);

  try {
    // 1. Non-existent file should return 404
    const nonExistent = await fetch(`${baseUrl}/uploads/non-existent-image-123.jpg`, { headers: { connection: 'close' } });
    assert.equal(nonExistent.status, 404);

    // 2. Subdirectory traversal attempt should return 404
    const subFolder = await fetch(`${baseUrl}/uploads/subfolder/test.jpg`, { headers: { connection: 'close' } });
    assert.equal(subFolder.status, 404);

    // 3. Synthetic upload with extension returns 200 with image/png MIME and caching headers
    const resWithExt = await fetch(`${baseUrl}/uploads/${testFileName}`, { headers: { connection: 'close' } });
    assert.equal(resWithExt.status, 200);
    assert.equal(resWithExt.headers.get('content-type'), 'image/png');
    assert.equal(resWithExt.headers.get('content-disposition'), 'inline');
    assert.equal(resWithExt.headers.get('cache-control'), 'public, max-age=86400');

    // 4. Synthetic upload without extension returns 200 with magic-byte detected MIME
    const resNoExt = await fetch(`${baseUrl}/uploads/${testLegacyName}`, { headers: { connection: 'close' } });
    assert.equal(resNoExt.status, 200);
    assert.equal(resNoExt.headers.get('content-type'), 'image/png');
  } finally {
    try { fs.unlinkSync(testFilePath); } catch {}
    try { fs.unlinkSync(testLegacyPath); } catch {}
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
});
