import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectCanonicalSubtype,
  extractBrands,
  extractPhysicalFeatures,
  analyzeMatchVisuals,
} from '../server/services/vision-matcher.js';
import { buildMatches, enhanceMatchesWithAI } from '../server/services/matcher.js';

test('detectCanonicalSubtype identifies canonical device and item subtypes', () => {
  assert.equal(detectCanonicalSubtype('Mobile phone', 'Electronics'), 'smartphone');
  assert.equal(detectCanonicalSubtype('redmi mobile phone', 'Electronics'), 'smartphone');
  assert.equal(detectCanonicalSubtype('iPhone 15 Pro', 'Electronics'), 'smartphone');
  assert.equal(detectCanonicalSubtype('MacBook Air M2', 'Electronics'), 'laptop');
  assert.equal(detectCanonicalSubtype('Canvas backpack', 'Bags'), 'backpack');
  assert.equal(detectCanonicalSubtype('Milton thermosteel', 'Water Bottles'), 'bottle');
});

test('extractBrands identifies known brand names across electronics and personal items', () => {
  assert.deepEqual(extractBrands('redmi mobile phone black color'), ['redmi']);
  assert.deepEqual(extractBrands('Apple iPhone 14 with silicone case'), ['apple', 'iphone']);
  assert.deepEqual(extractBrands('Wildcraft black backpack'), ['wildcraft']);
  assert.deepEqual(extractBrands('Unbranded blue umbrella'), []);
});

test('extractPhysicalFeatures extracts physical characteristics and descriptors', () => {
  const features = extractPhysicalFeatures('Black smartphone with dual camera and scratched screen');
  assert.ok(features.includes('camera'));
  assert.ok(features.includes('scratch') || features.includes('scratched'));
  assert.ok(features.includes('screen'));
});

test('analyzeMatchVisuals correctly matches photo against description (image-to-description)', async () => {
  const lostReport = {
    id: 'OT-26-1022',
    item: 'Mobile phone',
    category: 'Electronics',
    color: 'Black',
    description: 'Black smartphone, last used in the campus library.',
    image: '',
    type: 'lost',
  };

  const foundReport = {
    id: 'OT-26-2263',
    item: 'redmi mobile phone',
    category: 'Electronics',
    color: 'black',
    description: 'redmi phone, black colour.',
    image: '/uploads/d7b00e87179e6c5281ddd4de4e2dbb0b',
    type: 'found',
  };

  const result = await analyzeMatchVisuals({
    lostReport,
    foundReport,
    getImageBuffer: async () => ({ buffer: Buffer.from('fake-image-data'), mimetype: 'image/jpeg' }),
  });

  assert.ok(result);
  assert.equal(result.hasImageAnalysis, true);
  assert.ok(result.visualSimilarity >= 75, `Expected visualSimilarity >= 75, got ${result.visualSimilarity}`);
  assert.ok(result.reason.length > 0);
  assert.ok(result.details.length > 0);
});

test('enhanceMatchesWithAI asynchronously boosts and enriches candidate matches', async () => {
  const lostReport = {
    id: 'lost-1',
    ref: 'OT-26-1022',
    item: 'Mobile phone',
    category: 'Electronics',
    color: 'Black',
    location: 'Northstar College · Library',
    date: '2026-10-14',
    description: 'Black smartphone, last used in the campus library.',
    image: '',
    type: 'lost',
    status: 'Submitted',
  };

  const foundReport = {
    id: 'found-1',
    ref: 'OT-26-2263',
    item: 'redmi mobile phone',
    category: 'Electronics',
    color: 'black',
    location: 'In A block, classroom 1, section 1.',
    date: '2026-10-21',
    description: 'redmi phone, black colour.',
    image: '/uploads/d7b00e87179e6c5281ddd4de4e2dbb0b',
    type: 'found',
    status: 'Submitted',
  };

  const clean = (r) => ({ ...r });
  const publicReport = (r) => ({ ...r });

  const baseMatches = buildMatches([lostReport, foundReport], null, { clean, publicReport });
  assert.equal(baseMatches.length, 1);

  const enhanced = await enhanceMatchesWithAI(baseMatches, {
    getImageBuffer: async () => ({ buffer: Buffer.from('fake-jpeg-buffer'), mimetype: 'image/jpeg' }),
  });

  assert.equal(enhanced.length, 1);
  const match = enhanced[0];
  assert.equal(match.hasImageAnalysis, true);
  assert.ok(match.visualScore >= 75);
  assert.ok(match.score >= 75);
  assert.equal(match.aiVisionBadge, 'AI Vision & Description Verified');
  assert.ok(match.reasons.some((r) => r.includes('AI Vision') || r.includes('Visual')));
  assert.ok(match.limitations.includes('AI multimodal vision'));
});
