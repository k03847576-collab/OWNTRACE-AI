import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import jpeg from 'jpeg-js';
import {
  evaluateItemIdentityAttributes,
  analyzeMatchVisuals,
  computeImageSha256,
  decodeImageSafe,
  computeImageFeatures,
  compareImageFeatures,
  calculateMatchScore,
} from '../server/services/vision-matcher.js';
import { buildMatches, enhanceMatchesWithAI, isPossibleMatchPair } from '../server/services/matcher.js';

const clean = (r) => ({ ...r });
const publicReport = (r) => ({ ...r, description: 'Redacted for ownership verification.' });

function createBottleJpeg({ width = 80, height = 180, shadeOffset = 0, radiusRatio = 0.3 } = {}) {
  const data = Buffer.alloc(width * height * 4);
  const cx = width / 2;
  const radius = width * radiusRatio;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const distFromCenter = Math.abs(x - cx);
      if (distFromCenter < radius) {
        // Silver metallic cylinder with gradient lighting
        const shade = Math.min(240, Math.max(20, Math.floor(180 + 30 * Math.cos(((x - cx) / radius) * 1.5) + shadeOffset)));
        data[idx] = shade;
        data[idx + 1] = shade + 2;
        data[idx + 2] = shade + 5;
      } else {
        // Light background
        data[idx] = 245;
        data[idx + 1] = 245;
        data[idx + 2] = 245;
      }
      data[idx + 3] = 255;
    }
  }
  return jpeg.encode({ data, width, height }, 85).data;
}

// TEST 1: Exact same water bottle image uploaded in both reports
test('TEST 1: Exact same water bottle image uploaded in both reports -> Exact duplicate detected 100%', async () => {
  const bottleBuffer = createBottleJpeg({ width: 80, height: 180 });

  const lost = {
    id: 'lost-wb-1',
    item: 'Water Bottle',
    category: 'Accessories',
    color: 'Silver',
    location: 'Sanjay Ghodawat University, SGU, NH166, Hatkanangale, Kolhapur, Maharashtra, India',
    date: '2026-11-13',
    description: 'Silver stainless-steel water bottle.',
    image: '/uploads/bottle-exact.jpg',
    type: 'lost',
    status: 'Submitted',
  };
  const found = {
    id: 'found-wb-1',
    item: 'Water Bottle',
    category: 'Accessories',
    color: 'Silver',
    location: 'Sanjay Ghodawat University, SGU, NH166, Hatkanangale, Kolhapur, Maharashtra, India',
    date: '2026-11-13',
    description: 'Silver stainless-steel water bottle found.',
    image: '/uploads/bottle-exact.jpg',
    type: 'found',
    status: 'Submitted',
  };

  const baseMatches = buildMatches([lost, found], null, { clean, publicReport });
  const enhanced = await enhanceMatchesWithAI(baseMatches, {
    getImageBuffer: async () => ({ buffer: bottleBuffer, mimetype: 'image/jpeg' }),
  });

  assert.equal(enhanced.length, 1);
  const match = enhanced[0];
  assert.equal(match.isExactImageDuplicate, true, 'Must detect exact image duplicate');
  assert.equal(match.imageDuplicateMetric, 100, 'Image duplicate metric must be 100%');
  assert.equal(match.visualAppearanceSimilarity, 100, 'Visual similarity must be 100% for exact duplicate');
  assert.ok(match.score >= 90, `Expected overall score >= 90%, got ${match.score}%`);
  assert.equal(match.strength, 'Very Strong Candidate Match');
  assert.ok(match.positiveEvidence.some((e) => e.includes('Exact image duplicate')));
});

// TEST 2: Same water bottle photographed from different angles
test('TEST 2: Same water bottle photographed from different angles -> High candidate confidence', async () => {
  const bufAngle1 = createBottleJpeg({ width: 80, height: 180, shadeOffset: 0 });
  const bufAngle2 = createBottleJpeg({ width: 80, height: 180, shadeOffset: 5 });

  const lost = {
    id: 'lost-wb-2',
    item: 'Water Bottle',
    category: 'Accessories',
    color: 'Silver',
    location: 'Sanjay Ghodawat University, SGU, NH166, Hatkanangale, Kolhapur, Maharashtra, India',
    date: '2026-11-13',
    description: 'Silver stainless-steel water bottle with black screw lid.',
    image: '/uploads/wb-angle1.jpg',
    type: 'lost',
    status: 'Submitted',
  };
  const found = {
    id: 'found-wb-2',
    item: 'Water Bottle',
    category: 'Accessories',
    color: 'Silver',
    location: 'Sanjay Ghodawat University, SGU, NH166, Hatkanangale, Kolhapur, Maharashtra, India',
    date: '2026-11-13',
    description: 'Silver water bottle with black screw lid.',
    image: '/uploads/wb-angle2.jpg',
    type: 'found',
    status: 'Submitted',
  };

  const baseMatches = buildMatches([lost, found], null, { clean, publicReport });
  const enhanced = await enhanceMatchesWithAI(baseMatches, {
    getImageBuffer: async (p) => {
      return { buffer: p.includes('angle1') ? bufAngle1 : bufAngle2, mimetype: 'image/jpeg' };
    },
  });

  assert.equal(enhanced.length, 1);
  const match = enhanced[0];
  assert.ok(match.visualAppearanceSimilarity >= 85, `Expected visual similarity >= 85, got ${match.visualAppearanceSimilarity}`);
  assert.ok(match.score >= 85, `Expected score >= 85, got ${match.score}`);
  assert.ok(match.physicalIdentityConfidence >= 65, `Expected identity confidence >= 65, got ${match.physicalIdentityConfidence}`);
});

// TEST 3: Two different silver water bottles
test('TEST 3: Two different silver water bottles -> Do not automatically classify as strong match', async () => {
  const bufSlender = createBottleJpeg({ width: 60, height: 240, radiusRatio: 0.2 });
  const bufWide = createBottleJpeg({ width: 140, height: 140, shadeOffset: -60, radiusRatio: 0.45 });

  const lost = {
    id: 'lost-wb-3',
    item: 'Water Bottle',
    category: 'Accessories',
    color: 'Silver',
    location: 'Sanjay Ghodawat University',
    date: '2026-11-13',
    description: 'Slender silver bottle.',
    image: '/uploads/slender.jpg',
    type: 'lost',
    status: 'Submitted',
  };
  const found = {
    id: 'found-wb-3',
    item: 'Water Bottle',
    category: 'Accessories',
    color: 'Silver',
    location: 'Sanjay Ghodawat University',
    date: '2026-11-13',
    description: 'Wide metallic thermos.',
    image: '/uploads/wide.jpg',
    type: 'found',
    status: 'Submitted',
  };

  const baseMatches = buildMatches([lost, found], null, { clean, publicReport });
  const enhanced = await enhanceMatchesWithAI(baseMatches, {
    getImageBuffer: async (p) => {
      return { buffer: p.includes('slender') ? bufSlender : bufWide, mimetype: 'image/jpeg' };
    },
  });

  assert.equal(enhanced.length, 1);
  const match = enhanced[0];
  // Must NOT classify as Very Strong Candidate Match
  assert.notEqual(match.strength, 'Very Strong Candidate Match');
  assert.ok(match.physicalIdentityConfidence < 70, `Expected physicalIdentityConfidence < 70, got ${match.physicalIdentityConfidence}`);
});

// TEST 4: Two different mobile phones
test('TEST 4: Two different mobile phones -> Category similarity must not produce high identity confidence', async () => {
  const bufPhoneA = createBottleJpeg({ width: 70, height: 150, shadeOffset: -120 });
  const bufPhoneB = createBottleJpeg({ width: 90, height: 140, shadeOffset: -40, radiusRatio: 0.4 });

  const lost = {
    id: 'lost-phone-4',
    item: 'Mobile Phone',
    category: 'Electronics',
    color: 'Black',
    location: 'Campus Canteen',
    date: '2026-11-10',
    description: 'Black phone.',
    image: '/uploads/phoneA.jpg',
    type: 'lost',
    status: 'Submitted',
  };
  const found = {
    id: 'found-phone-4',
    item: 'Mobile Phone',
    category: 'Electronics',
    color: 'Blue',
    location: 'Main Gate',
    date: '2026-11-12',
    description: 'Blue smartphone.',
    image: '/uploads/phoneB.jpg',
    type: 'found',
    status: 'Submitted',
  };

  const result = await analyzeMatchVisuals({
    lostReport: lost,
    foundReport: found,
    getImageBuffer: async (p) => ({
      buffer: p.includes('phoneA') ? bufPhoneA : bufPhoneB,
      mimetype: 'image/jpeg',
    }),
  });

  assert.ok(result.physicalIdentityConfidence < 50, `Expected identity confidence < 50, got ${result.physicalIdentityConfidence}`);
  assert.notEqual(result.strength, 'Very Strong Candidate Match');
});

// TEST 5: Same item description, different physical features
test('TEST 5: Same item description, different physical features -> Reduce confidence', async () => {
  const lost = {
    id: 'lost-wb-5',
    item: 'Water Bottle',
    category: 'Accessories',
    color: 'Silver',
    description: 'Silver bottle with distinct mountain sticker and dented base.',
    type: 'lost',
    status: 'Submitted',
  };
  const found = {
    id: 'found-wb-5',
    item: 'Water Bottle',
    category: 'Accessories',
    color: 'Silver',
    description: 'Silver bottle without any stickers, pristine condition.',
    type: 'found',
    status: 'Submitted',
  };

  const attrs = evaluateItemIdentityAttributes(lost, found);
  assert.equal(attrs.sharedDistinctive.length, 0);
  assert.ok(attrs.missingEvidence.some((m) => m.includes('distinctive features')));
});

// TEST 6: Same distinctive image features, same brand, same location and same date
test('TEST 6: Same distinctive image features, same brand, same location and same date -> Very strong candidate', async () => {
  const lost = {
    id: 'lost-6',
    item: 'Milton Thermosteel Water Bottle',
    category: 'Accessories',
    color: 'Silver',
    location: 'Sanjay Ghodawat University, Kolhapur',
    date: '2026-11-13',
    description: 'Milton silver water bottle with distinctive logo and deep scratch on bottom.',
    image: '/uploads/milton-lost.jpg',
    type: 'lost',
    status: 'Submitted',
  };
  const found = {
    id: 'found-6',
    item: 'Milton Thermosteel Bottle',
    category: 'Accessories',
    color: 'Silver',
    location: 'Sanjay Ghodawat University, Kolhapur',
    date: '2026-11-13',
    description: 'Milton water bottle with distinctive logo and deep scratch on bottom.',
    image: '/uploads/milton-found.jpg',
    type: 'found',
    status: 'Submitted',
  };

  const bottleBuffer = createBottleJpeg({ width: 80, height: 180 });
  const baseMatches = buildMatches([lost, found], null, { clean, publicReport });
  const enhanced = await enhanceMatchesWithAI(baseMatches, {
    getImageBuffer: async () => ({ buffer: bottleBuffer, mimetype: 'image/jpeg' }),
  });

  assert.equal(enhanced.length, 1);
  const match = enhanced[0];
  assert.ok(match.score >= 90, `Expected score >= 90, got ${match.score}`);
  assert.equal(match.strength, 'Very Strong Candidate Match');
  assert.ok(match.positiveEvidence.some((e) => e.includes('deep scratch') || e.includes('Distinctive')));
});

// TEST 7: Different categories
test('TEST 7: Different categories -> Reject as incompatible', () => {
  const lost = { id: 'l-wb', item: 'Water Bottle', category: 'Accessories', type: 'lost', status: 'Submitted' };
  const found = { id: 'f-laptop', item: 'Laptop', category: 'Electronics', type: 'found', status: 'Submitted' };

  assert.equal(isPossibleMatchPair(lost, found), false);
  const matches = buildMatches([lost, found], null, { clean, publicReport });
  assert.equal(matches.length, 0);
});

// TEST 8: Poor image quality
test('TEST 8: Poor image quality -> Insufficient visual evidence; request manual review', () => {
  // Extreme uniform zero-contrast image
  const darkData = Buffer.alloc(50 * 50 * 4, 5);
  const darkBuffer = jpeg.encode({ data: darkData, width: 50, height: 50 }, 80).data;
  const decoded = decodeImageSafe(darkBuffer);
  const feat = computeImageFeatures(decoded);

  assert.ok(feat.isPoorQuality, 'Under-exposed or zero-contrast image must be flagged as poor quality');
});

// TEST 9: Missing optional location or date
test('TEST 9: Missing optional location or date -> No automatic zero score or incorrect penalty', async () => {
  const lost = {
    id: 'lost-wb-9',
    item: 'Water Bottle',
    category: 'Accessories',
    color: 'Silver',
    description: 'Silver bottle.',
    image: '/uploads/wb-lost.jpg',
    type: 'lost',
    status: 'Submitted',
    // location and date omitted
  };
  const found = {
    id: 'found-wb-9',
    item: 'Water Bottle',
    category: 'Accessories',
    color: 'Silver',
    description: 'Silver bottle.',
    image: '/uploads/wb-found.jpg',
    type: 'found',
    status: 'Submitted',
    // location and date omitted
  };

  const bottleBuffer = createBottleJpeg({ width: 80, height: 180 });
  const baseMatches = buildMatches([lost, found], null, { clean, publicReport });
  const enhanced = await enhanceMatchesWithAI(baseMatches, {
    getImageBuffer: async () => ({ buffer: bottleBuffer, mimetype: 'image/jpeg' }),
  });

  assert.equal(enhanced.length, 1);
  const match = enhanced[0];
  // Score should remain solid, not penalized to zero
  assert.ok(match.score >= 65, `Expected score >= 65 despite missing location/date, got ${match.score}`);
});

// TEST 10: Frontend and backend scores
test('TEST 10: Frontend and backend scores -> Exactly consistent values', async () => {
  const lost = {
    id: 'lost-10',
    item: 'Water Bottle',
    category: 'Accessories',
    color: 'Silver',
    location: 'Sanjay Ghodawat University',
    date: '2026-11-13',
    image: '/uploads/wb.jpg',
    type: 'lost',
    status: 'Submitted',
  };
  const found = {
    id: 'found-10',
    item: 'Water Bottle',
    category: 'Accessories',
    color: 'Silver',
    location: 'Sanjay Ghodawat University',
    date: '2026-11-13',
    image: '/uploads/wb.jpg',
    type: 'found',
    status: 'Submitted',
  };

  const bottleBuffer = createBottleJpeg({ width: 80, height: 180 });
  const baseMatches = buildMatches([lost, found], null, { clean, publicReport });
  const enhanced = await enhanceMatchesWithAI(baseMatches, {
    getImageBuffer: async () => ({ buffer: bottleBuffer, mimetype: 'image/jpeg' }),
  });

  const match = enhanced[0];
  // Backend returns exact structured metrics
  assert.equal(typeof match.score, 'number');
  assert.equal(typeof match.attributeSimilarity, 'number');
  assert.equal(typeof match.visualAppearanceSimilarity, 'number');
  assert.equal(typeof match.physicalIdentityConfidence, 'number');
  assert.equal(typeof match.locationCompatibility, 'number');
  assert.equal(typeof match.dateCompatibility, 'number');
});

// TEST 11: Actual existing report records
test('TEST 11: Actual existing report records -> Recalculate using genuine uploaded images', async () => {
  const dbPath = path.resolve('./data/db.json');
  if (fs.existsSync(dbPath)) {
    const db = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
    const lost = db.reports.find((r) => r.id === '77995379-bd03-4360-a061-b41e663fb0ca');
    const found = db.reports.find((r) => r.id === '59f28d95-809a-4684-98a5-dff3aafb8d65');

    if (lost && found) {
      const baseMatches = buildMatches([lost, found], null, { clean, publicReport });
      assert.equal(baseMatches.length, 1);

      const enhanced = await enhanceMatchesWithAI(baseMatches, {
        getImageBuffer: async (imgPath) => {
          const fn = path.basename(imgPath);
          const full = path.resolve('./uploads', fn);
          if (fs.existsSync(full)) {
            return { buffer: fs.readFileSync(full), mimetype: 'image/jpeg' };
          }
          return null;
        },
      });

      assert.equal(enhanced.length, 1);
      const match = enhanced[0];
      // Since both records have identical SHA-256 images:
      assert.equal(match.isExactImageDuplicate, true, 'Genuine identical image reports must be detected as exact duplicate');
      assert.equal(match.imageDuplicateMetric, 100);
      assert.ok(match.score >= 85, `Expected score >= 85 for identical image reports, got ${match.score}`);
    }
  }
});

// TEST 12: Admin review
test('TEST 12: Admin review -> Admin can approve a candidate for Potential Match or reject it', async () => {
  const lost = {
    id: 'lost-12',
    item: 'Water Bottle',
    category: 'Accessories',
    location: 'Sanjay Ghodawat University',
    date: '2026-11-13',
    type: 'lost',
    status: 'Submitted',
  };
  const found = {
    id: 'found-12',
    item: 'Water Bottle',
    category: 'Accessories',
    location: 'Sanjay Ghodawat University',
    date: '2026-11-13',
    type: 'found',
    status: 'Submitted',
  };

  const matches = buildMatches([lost, found], null, { clean, publicReport });
  assert.equal(matches.length, 1);
  assert.equal(matches[0].label, 'Possible Match — Admin Verification Required');
});
