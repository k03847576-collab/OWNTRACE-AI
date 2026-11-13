import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateItemIdentityAttributes,
  analyzeMatchVisuals,
} from '../server/services/vision-matcher.js';
import { buildMatches, enhanceMatchesWithAI, isPossibleMatchPair } from '../server/services/matcher.js';

const clean = (r) => ({ ...r });
const publicReport = (r) => ({ ...r, description: 'Redacted for ownership verification.' });

test('TEST 1: Lost Black Redmi phone vs Found different Black Redmi phone -> No strong identity match', async () => {
  const lost = {
    id: 'lost-t1',
    ref: 'OT-26-101',
    item: 'Redmi mobile phone',
    category: 'Electronics',
    color: 'black',
    location: 'Campus Library',
    date: '2026-10-14',
    description: 'Black Redmi smartphone lost in library.',
    type: 'lost',
    status: 'Submitted',
  };
  const found = {
    id: 'found-t1',
    ref: 'OT-26-102',
    item: 'Redmi mobile phone',
    category: 'Electronics',
    color: 'black',
    location: 'Cafeteria',
    date: '2026-10-18',
    description: 'Found black Redmi phone on table.',
    image: '/uploads/phone1.jpg',
    type: 'found',
    status: 'Submitted',
  };

  const baseMatches = buildMatches([lost, found], null, { clean, publicReport });
  const enhanced = await enhanceMatchesWithAI(baseMatches, {
    getImageBuffer: async () => ({ buffer: Buffer.from('fake-phone'), mimetype: 'image/jpeg' }),
  });

  assert.equal(enhanced.length, 1);
  const match = enhanced[0];
  // Must NOT generate an 85%+ false positive for generic identical-model phones
  assert.ok(match.score < 70, `Expected score < 70 for generic phones without distinctive features, got ${match.score}`);
  assert.ok(match.physicalIdentityConfidence < 50, `Expected physicalIdentityConfidence < 50, got ${match.physicalIdentityConfidence}`);
  assert.notEqual(match.strength, 'Strong Candidate Match');
  assert.ok(match.missingEvidence.some((m) => m.includes('distinctive physical features') || m.includes('marks')));
});

test('TEST 2: Lost Samsung phone vs Found Apple iPhone -> Strong contradiction; reject as identity match', async () => {
  const lostSamsung = {
    id: 'lost-sam',
    item: 'Samsung Galaxy S22',
    category: 'Electronics',
    color: 'Black',
    description: 'Black Samsung smartphone.',
    type: 'lost',
    status: 'Submitted',
  };
  const foundApple = {
    id: 'found-apple',
    item: 'Apple iPhone 13',
    category: 'Electronics',
    color: 'Black',
    description: 'Black iPhone.',
    type: 'found',
    status: 'Submitted',
  };

  assert.equal(isPossibleMatchPair(lostSamsung, foundApple), false, 'Brand contradiction must prevent candidate pair qualification');
  const matches = buildMatches([lostSamsung, foundApple], null, { clean, publicReport });
  assert.equal(matches.length, 0, 'Conflicting brands must be rejected from matches');
});

test('TEST 3: Lost Black leather wallet vs Found different black leather wallet -> No strong identity match', async () => {
  const lostWallet = {
    id: 'lost-w',
    item: 'Wallet',
    category: 'Wallets',
    color: 'Black',
    location: 'Parking Block',
    date: '2026-10-10',
    description: 'Black leather wallet.',
    type: 'lost',
    status: 'Submitted',
  };
  const foundWallet = {
    id: 'found-w',
    item: 'Black wallet',
    category: 'Wallets',
    color: 'Black',
    location: 'Parking Block',
    date: '2026-10-11',
    description: 'Black leather wallet found near car.',
    image: '/uploads/wallet.jpg',
    type: 'found',
    status: 'Submitted',
  };

  const baseMatches = buildMatches([lostWallet, foundWallet], null, { clean, publicReport });
  const enhanced = await enhanceMatchesWithAI(baseMatches, {
    getImageBuffer: async () => ({ buffer: Buffer.from('fake-wallet'), mimetype: 'image/jpeg' }),
  });

  assert.equal(enhanced.length, 1);
  const match = enhanced[0];
  assert.ok(match.score < 70, `Expected score < 70 for generic wallets, got ${match.score}`);
  assert.ok(match.physicalIdentityConfidence < 50, `Expected physicalIdentityConfidence < 50, got ${match.physicalIdentityConfidence}`);
});

test('TEST 4: Lost specific wallet with distinctive logo and damaged corner vs Found with matching features -> Potential candidate', async () => {
  const lostDistinctive = {
    id: 'lost-dw',
    item: 'Leather wallet',
    category: 'Wallets',
    color: 'Brown',
    location: 'Library',
    date: '2026-10-15',
    description: 'Brown leather wallet with distinctive logo and damaged corner.',
    type: 'lost',
    status: 'Submitted',
  };
  const foundDistinctive = {
    id: 'found-dw',
    item: 'Brown wallet',
    category: 'Wallets',
    color: 'Brown',
    location: 'Library',
    date: '2026-10-16',
    description: 'Brown wallet with distinctive logo and damaged corner.',
    image: '/uploads/distinct-wallet.jpg',
    type: 'found',
    status: 'Submitted',
  };

  const baseMatches = buildMatches([lostDistinctive, foundDistinctive], null, { clean, publicReport });
  const enhanced = await enhanceMatchesWithAI(baseMatches, {
    getImageBuffer: async () => ({ buffer: Buffer.from('fake-dist-wallet'), mimetype: 'image/jpeg' }),
  });

  assert.equal(enhanced.length, 1);
  const match = enhanced[0];
  assert.ok(match.score >= 70, `Expected score >= 70 for matching distinctive features, got ${match.score}`);
  assert.ok(match.physicalIdentityConfidence >= 70, `Expected physicalIdentityConfidence >= 70, got ${match.physicalIdentityConfidence}`);
  assert.ok(match.positiveEvidence.some((e) => e.includes('Distinctive') || e.includes('damaged corner')));
});

test('TEST 5: Lost Laptop vs Found Backpack -> Incompatible categories rejected', () => {
  const lost = { id: 'l-lap', item: 'Laptop', category: 'Electronics', type: 'lost', status: 'Submitted' };
  const found = { id: 'f-bag', item: 'Backpack', category: 'Bags', type: 'found', status: 'Submitted' };

  assert.equal(isPossibleMatchPair(lost, found), false);
  const matches = buildMatches([lost, found], null, { clean, publicReport });
  assert.equal(matches.length, 0);
});

test('TEST 6: Lost Redmi with blue case vs Found Redmi with blue case and damage -> Higher candidate confidence', async () => {
  const lost = {
    id: 'l-case',
    item: 'Redmi phone',
    category: 'Electronics',
    color: 'Black',
    location: 'Northstar College · Library',
    date: '2026-10-14',
    description: 'Redmi smartphone with blue protective case.',
    type: 'lost',
    status: 'Submitted',
  };
  const found = {
    id: 'f-case',
    item: 'Redmi mobile phone',
    category: 'Electronics',
    color: 'black',
    location: 'Northstar College · Library',
    date: '2026-10-15',
    description: 'Redmi phone with blue protective case and visible cracked screen damage.',
    image: '/uploads/blue-case.jpg',
    type: 'found',
    status: 'Submitted',
  };

  const baseMatches = buildMatches([lost, found], null, { clean, publicReport });
  const enhanced = await enhanceMatchesWithAI(baseMatches, {
    getImageBuffer: async () => ({ buffer: Buffer.from('fake-case-phone'), mimetype: 'image/jpeg' }),
  });

  assert.equal(enhanced.length, 1);
  const match = enhanced[0];
  assert.ok(match.score >= 75, `Expected score >= 75 for matching custom case, got ${match.score}`);
  assert.ok(match.positiveEvidence.some((e) => e.includes('blue protective case') || e.includes('Distinctive')));
});

test('TEST 7: Two different phones with similar colors -> Do not generate an artificially high visual identity score', async () => {
  const lost = {
    id: 'l-p1',
    item: 'Phone',
    category: 'Electronics',
    color: 'Black',
    description: 'Black mobile phone.',
    type: 'lost',
    status: 'Submitted',
  };
  const found = {
    id: 'f-p2',
    item: 'Phone',
    category: 'Electronics',
    color: 'Black',
    description: 'Black phone with no identifying marks.',
    image: '/uploads/phone2.jpg',
    type: 'found',
    status: 'Submitted',
  };

  const result = await analyzeMatchVisuals({
    lostReport: lost,
    foundReport: found,
    getImageBuffer: async () => ({ buffer: Buffer.from('fake'), mimetype: 'image/jpeg' }),
  });

  assert.ok(result.physicalIdentityConfidence < 50, `Expected physicalIdentityConfidence < 50, got ${result.physicalIdentityConfidence}`);
});

test('TEST 8: Matching item descriptions but no images -> Uncertain; request manual review', async () => {
  const lost = {
    id: 'l-txt',
    item: 'Backpack',
    category: 'Bags',
    color: 'Black',
    location: 'Lab',
    date: '2026-10-20',
    description: 'Black canvas backpack.',
    image: '',
    type: 'lost',
    status: 'Submitted',
  };
  const found = {
    id: 'f-txt',
    item: 'Black backpack',
    category: 'Bags',
    color: 'Black',
    location: 'Lab',
    date: '2026-10-20',
    description: 'Canvas backpack.',
    image: '',
    type: 'found',
    status: 'Submitted',
  };

  const baseMatches = buildMatches([lost, found], null, { clean, publicReport });
  const enhanced = await enhanceMatchesWithAI(baseMatches, {
    getImageBuffer: null,
  });

  assert.equal(enhanced.length, 1);
  const match = enhanced[0];
  assert.equal(match.hasImageAnalysis, false);
  assert.ok(match.aiRecommendation.includes('review') || match.aiRecommendation.includes('lead') || match.aiRecommendation.includes('evidence'));
});

test('TEST 9: Matching images but contradictory brand/model information -> Downgrade or reject the match', async () => {
  const lost = {
    id: 'l-brand-c',
    item: 'Dell Laptop',
    category: 'Electronics',
    description: 'Dell XPS 13 silver.',
    type: 'lost',
    status: 'Submitted',
  };
  const found = {
    id: 'f-brand-c',
    item: 'HP Laptop',
    category: 'Electronics',
    description: 'HP Pavilion laptop silver.',
    type: 'found',
    status: 'Submitted',
  };

  assert.equal(isPossibleMatchPair(lost, found), false, 'Contradictory brands must not qualify');
  const matches = buildMatches([lost, found], null, { clean, publicReport });
  assert.equal(matches.length, 0);
});

test('TEST 10: Completely unrelated reports -> No recommended match', () => {
  const lost = { id: 'l-key', item: 'Car key', category: 'Keys', color: 'Silver', type: 'lost', status: 'Submitted' };
  const found = { id: 'f-umb', item: 'Umbrella', category: 'Other', color: 'Red', type: 'found', status: 'Submitted' };

  assert.equal(isPossibleMatchPair(lost, found), false);
  const matches = buildMatches([lost, found], null, { clean, publicReport });
  assert.equal(matches.length, 0);
});

test('TEST 11: Existing valid reports and match records are preserved', () => {
  const lost = {
    id: 'OT-26-1042-lost',
    item: 'Canvas backpack',
    category: 'Bags',
    color: 'Black',
    location: 'Northstar College · Library',
    date: '2026-10-17',
    description: 'Black canvas backpack with a white mountain sticker.',
    type: 'lost',
    status: 'Potential Match',
    ownerId: 'demo-user',
  };
  const found = {
    id: 'OT-26-1042-found',
    item: 'Black backpack',
    category: 'Bags',
    color: 'Black',
    location: 'Northstar College · Library',
    date: '2026-10-17',
    description: 'Canvas backpack with a white mountain sticker.',
    type: 'found',
    status: 'Potential Match',
    ownerId: 'demo-staff',
  };

  assert.equal(isPossibleMatchPair(lost, found), true);
  const matches = buildMatches([lost, found], null, { clean, publicReport });
  assert.equal(matches.length, 1);
  assert.equal(matches[0].id, 'OT-26-1042-lost-OT-26-1042-found');
});

test('TEST 12: Admin can review candidate and transitions behave appropriately', async () => {
  const lost = {
    id: 'lost-rev',
    item: 'Mobile phone',
    category: 'Electronics',
    color: 'Black',
    location: 'Campus Library',
    date: '2026-10-14',
    description: 'Black smartphone.',
    type: 'lost',
    status: 'Submitted',
  };
  const found = {
    id: 'found-rev',
    item: 'Redmi mobile phone',
    category: 'Electronics',
    color: 'black',
    location: 'Campus Library',
    date: '2026-10-15',
    description: 'Black phone.',
    type: 'found',
    status: 'Submitted',
  };

  const matches = buildMatches([lost, found], null, { clean, publicReport });
  assert.equal(matches.length, 1);
  assert.equal(matches[0].label, 'Possible Match — Admin Verification Required');
});
