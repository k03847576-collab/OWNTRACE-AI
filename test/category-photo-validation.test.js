import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  detectCategoryFromLabels,
  isImageLabelMatchingCategory,
} from '../shared/item-categories.js';
import { validateImageWithAI, VALIDATION_MESSAGES } from '../server/services/vision-validator.js';
import { signUserToken } from '../server/services/auth-tokens.js';

process.env.OWNTRACE_SKIP_ENV_FILE = 'true';
process.env.PERSISTENCE_MODE = 'json';
process.env.DEMO_MODE = 'true';
process.env.AI_PROVIDER = 'mock';

const { app, jwtSecret } = await import('../server/index.js');

const validPng = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6360000002000154a24f9a0000000049454e44ae426082', 'hex');

test('TEST 1: Selected category: Electronics + Uploaded image: Laptop -> Accepted', async () => {
  const result = await validateImageWithAI({
    buffer: validPng,
    mimetype: 'image/png',
    category: 'Electronics',
    type: 'lost',
    item: 'Laptop',
    provider: 'mock',
    testScenario: 'laptop',
  });

  assert.equal(result.status, 'VALID');
  assert.equal(result.valid, true);
  assert.equal(result.selectedCategory, 'Electronics');
  assert.equal(result.detectedObject, 'Laptop');
  assert.equal(result.message, VALIDATION_MESSAGES.VALID);
});

test('TEST 2: Selected category: Electronics + Uploaded image: Water Bottle -> Rejected', async () => {
  const result = await validateImageWithAI({
    buffer: validPng,
    mimetype: 'image/png',
    category: 'Electronics',
    type: 'lost',
    item: 'Water Bottle',
    provider: 'mock',
    testScenario: 'water bottle',
  });

  assert.equal(result.status, 'INVALID');
  assert.equal(result.valid, false);
  assert.equal(result.selectedCategory, 'Electronics');
  assert.equal(result.detectedObject, 'Water bottle');
  assert.equal(result.message, VALIDATION_MESSAGES.INVALID);
});

test('TEST 3: Selected category: Bags + Uploaded image: Backpack -> Accepted', async () => {
  const result = await validateImageWithAI({
    buffer: validPng,
    mimetype: 'image/png',
    category: 'Bags',
    type: 'lost',
    item: 'Backpack',
    provider: 'mock',
    testScenario: 'backpack',
  });

  assert.equal(result.status, 'VALID');
  assert.equal(result.valid, true);
  assert.equal(result.selectedCategory, 'Bags');
  assert.equal(result.detectedObject, 'Backpack');
  assert.equal(result.message, VALIDATION_MESSAGES.VALID);
});

test('TEST 4: Selected category: Documents + Uploaded image: Shoes -> Rejected', async () => {
  const result = await validateImageWithAI({
    buffer: validPng,
    mimetype: 'image/png',
    category: 'Documents',
    type: 'found',
    item: 'Shoes',
    provider: 'mock',
    testScenario: 'shoes',
  });

  assert.equal(result.status, 'INVALID');
  assert.equal(result.valid, false);
  assert.equal(result.selectedCategory, 'Documents');
  assert.equal(result.detectedObject, 'Shoes');
  assert.equal(result.message, VALIDATION_MESSAGES.INVALID);
});

test('TEST 5: Selected category: Clothing + Uploaded image: Shirt -> Accepted', async () => {
  const result = await validateImageWithAI({
    buffer: validPng,
    mimetype: 'image/png',
    category: 'Clothing',
    type: 'found',
    item: 'Shirt',
    provider: 'mock',
    testScenario: 'shirt',
  });

  assert.equal(result.status, 'VALID');
  assert.equal(result.valid, true);
  assert.equal(result.selectedCategory, 'Clothing');
  assert.equal(result.detectedObject, 'Shirt');
  assert.equal(result.message, VALIDATION_MESSAGES.VALID);
});

test('TEST 6: Selected category: Electronics + Blurry or unclear object -> Ask user to upload clearer image', async () => {
  const result = await validateImageWithAI({
    buffer: validPng,
    mimetype: 'image/png',
    category: 'Electronics',
    type: 'lost',
    item: 'Something',
    provider: 'mock',
    testScenario: 'blurry',
  });

  assert.equal(result.status, 'UNCERTAIN');
  assert.equal(result.valid, false);
  assert.equal(result.selectedCategory, 'Electronics');
  assert.equal(result.detectedObject, 'Unclear');
  assert.equal(result.message, VALIDATION_MESSAGES.UNCERTAIN);
});

test('TEST 7: AI API unavailable -> Proper validation service error, do not accept report without validation', async () => {
  const result = await validateImageWithAI({
    buffer: validPng,
    mimetype: 'image/png',
    category: 'Electronics',
    type: 'lost',
    item: 'Laptop',
    provider: 'mock',
    testScenario: 'api_unavailable',
  });

  assert.equal(result.status, 'ERROR');
  assert.equal(result.valid, false);
  assert.equal(result.message, VALIDATION_MESSAGES.ERROR);
});

test('TEST 8: Submitting an invalid image via direct API request -> Backend rejects submission (HTTP 400)', async () => {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Generate valid JWT for existing demo user
    const token = signUserToken(
      { id: 'demo-user', role: 'user', email: 'demo@owntrace.local', tokenVersion: 0 },
      jwtSecret
    );

    // 2. Submit report with mismatched image (Water bottle in Electronics) directly via API
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const form = new FormData();
    form.append('type', 'lost');
    form.append('category', 'Electronics');
    form.append('item', 'Smartphone');
    form.append('color', 'Black');
    form.append('location', 'Library L2');
    form.append('description', 'Dropped near the charging table.');
    form.append('date', today);
    form.append('testScenario', 'water bottle'); // Simulates an uploaded water bottle image
    form.append('images', new Blob([validPng], { type: 'image/png' }), 'water-bottle.png');

    const reportRes = await fetch(`${baseUrl}/api/reports`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });

    assert.equal(reportRes.status, 400);
    const data = await reportRes.json();
    assert.equal(data.error, VALIDATION_MESSAGES.INVALID);
    assert.equal(data.validation?.status, 'INVALID');
    assert.equal(data.validation?.selectedCategory, 'Electronics');
    assert.equal(data.validation?.detectedObject, 'Water bottle');

    // 3. Verify no report was created in the database
    const listRes = await fetch(`${baseUrl}/api/reports`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const listData = await listRes.json();
    const foundMismatched = listData.reports.some((r) => r.item === 'Smartphone' && r.description.includes('Dropped near the charging table.'));
    assert.equal(foundMismatched, false, 'Invalid report must never be created in database');
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
});
