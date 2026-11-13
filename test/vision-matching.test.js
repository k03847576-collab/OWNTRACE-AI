import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectCanonicalSubtype,
  extractBrands,
  getCanonicalBrand,
  extractPhysicalFeatures,
  extractDistinctiveFeatures,
  evaluateItemIdentityAttributes,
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

test('extractBrands and getCanonicalBrand identifies known brands and families', () => {
  assert.deepEqual(extractBrands('redmi mobile phone black color'), ['redmi']);
  assert.equal(getCanonicalBrand('redmi mobile phone'), 'xiaomi');
  assert.equal(getCanonicalBrand('Apple iPhone 14 with silicone case'), 'apple');
  assert.equal(getCanonicalBrand('Samsung Galaxy S22'), 'samsung');
  assert.equal(getCanonicalBrand('Wildcraft black backpack'), 'wildcraft');
  assert.equal(getCanonicalBrand('Unbranded blue umbrella'), null);
});

test('extractDistinctiveFeatures extracts damage, stickers, and custom cases', () => {
  const features = extractDistinctiveFeatures('Redmi phone with cracked screen, white mountain sticker and blue protective case');
  assert.ok(features.includes('cracked screen') || features.includes('crack') || features.includes('cracked'));
  assert.ok(features.includes('mountain sticker') || features.includes('white mountain sticker') || features.includes('sticker'));
  assert.ok(features.includes('blue protective case') || features.includes('blue case') || features.includes('protective case'));
});

test('evaluateItemIdentityAttributes separates generic resemblance from individual identity', () => {
  const genericLost = {
    item: 'Mobile phone',
    category: 'Electronics',
    color: 'Black',
    description: 'Black smartphone lost in library.',
  };
  const genericFound = {
    item: 'Redmi mobile phone',
    category: 'Electronics',
    color: 'black',
    description: 'redmi phone, black colour.',
  };

  const evalResult = evaluateItemIdentityAttributes(genericLost, genericFound);
  assert.equal(evalResult.subtypeMatch, true);
  assert.equal(evalResult.sharedDistinctive.length, 0);
  assert.ok(evalResult.missingEvidence.some((m) => m.includes('distinctive physical features') || m.includes('brand')));
});

test('analyzeMatchVisuals classifies generic phone without distinctive marks as low physical identity', async () => {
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
  assert.equal(result.categoryCompatibility, 'Compatible');
  // Two generic phones with no distinctive marks MUST NOT get 75%+ identity confidence!
  assert.ok(result.physicalIdentityConfidence < 50, `Expected physicalIdentityConfidence < 50, got ${result.physicalIdentityConfidence}`);
  assert.ok(result.score < 55, `Expected calibrated score < 55, got ${result.score}`);
  assert.ok(result.aiRecommendation.includes('Low') || result.aiRecommendation.includes('Weak') || result.aiRecommendation.includes('Manual review'));;
});

test('enhanceMatchesWithAI yields high confidence only when distinctive features align', async () => {
  const lostDistinctive = {
    id: 'lost-dist',
    ref: 'OT-26-5011',
    item: 'Redmi Note smartphone',
    category: 'Electronics',
    color: 'Black',
    location: 'Campus Library',
    date: '2026-10-18',
    description: 'Black Redmi smartphone with blue protective case and cracked screen on upper corner.',
    image: '/uploads/lost-phone.jpg',
    type: 'lost',
    status: 'Submitted',
  };

  const foundDistinctive = {
    id: 'found-dist',
    ref: 'OT-26-5012',
    item: 'Redmi mobile phone',
    category: 'Electronics',
    color: 'black',
    location: 'Campus Library',
    date: '2026-10-19',
    description: 'Redmi phone with blue protective case and cracked screen.',
    image: '/uploads/d7b00e87179e6c5281ddd4de4e2dbb0b',
    type: 'found',
    status: 'Submitted',
  };

  const clean = (r) => ({ ...r });
  const publicReport = (r) => ({ ...r });

  const baseMatches = buildMatches([lostDistinctive, foundDistinctive], null, { clean, publicReport });
  assert.equal(baseMatches.length, 1);

  const enhanced = await enhanceMatchesWithAI(baseMatches, {
    getImageBuffer: async () => ({ buffer: Buffer.from('fake-jpeg-buffer'), mimetype: 'image/jpeg' }),
  });

  assert.equal(enhanced.length, 1);
  const match = enhanced[0];
  assert.equal(match.hasImageAnalysis, true);
  assert.ok(match.physicalIdentityConfidence >= 75, `Expected physicalIdentityConfidence >= 75, got ${match.physicalIdentityConfidence}`);
  assert.ok(match.score >= 75, `Expected score >= 75, got ${match.score}`);
  assert.equal(match.aiVisionBadge, 'Verified Physical Identity');
  assert.ok(match.positiveEvidence.some((e) => e.includes('Distinctive') || e.includes('cracked screen') || e.includes('blue protective case')));
});
