import assert from 'node:assert/strict';
import test from 'node:test';
import { buildMatches } from '../server/services/matcher.js';

const clean = (report) => ({ ...report });
const publicReport = (report) => ({ ...report, description: 'Redacted for ownership verification.' });

const lost = {
  id: 'lost-backpack', type: 'lost', ownerId: 'owner', item: 'Canvas backpack', category: 'Bags', color: 'Black',
  description: 'Black canvas backpack with a white mountain patch.', location: 'Campus library', date: '2026-10-17', status: 'Submitted',
};
const found = {
  id: 'found-backpack', type: 'found', ownerId: 'staff', item: 'Black backpack', category: 'Bags', color: 'Black',
  description: 'Canvas backpack with a white mountain patch on the front.', location: 'Campus library', date: '2026-10-18', status: 'Under Review',
};
const unrelated = {
  id: 'found-tote', type: 'found', ownerId: 'staff', item: 'Red tote', category: 'Bags', color: 'Red',
  description: 'Red tote with handles.', location: 'Other building', date: '2026-10-18', status: 'Under Review',
};

test('a strong, explainable lost/found pair is a possible match exactly once', () => {
  const matches = buildMatches([lost, found, found], null, { clean, publicReport });
  assert.equal(matches.length, 1);
  assert.equal(matches[0].id, 'lost-backpack-found-backpack');
  assert.equal(matches[0].label, 'Possible Match — Admin Verification Required');
  assert.ok(matches[0].reasons.includes('Same item category'));
  assert.ok(matches[0].reasons.some((reason) => /distinctive report details overlap/.test(reason)));
});

test('same-category but unrelated reports are not treated as possible matches', () => {
  const matches = buildMatches([lost, unrelated], null, { clean, publicReport });
  assert.deepEqual(matches, []);
});

test('user candidate results retain found-report redaction', () => {
  const matches = buildMatches([lost, found], { id: 'owner', role: 'user' }, { clean, publicReport });
  assert.equal(matches.length, 1);
  assert.equal(matches[0].found.description, 'Redacted for ownership verification.');
});

test('normalizes case, whitespace, punctuation, common wording, and colour variants', () => {
  const variationLost = {
    ...lost,
    id: 'lost-variation',
    item: '  Canvas Back-Pack! ',
    category: 'BAGS',
    color: 'Navy blue',
    description: 'White mountain stickers; canvas straps.',
    location: 'North Campus / Library',
  };
  const variationFound = {
    ...found,
    id: 'found-variation',
    item: 'canvas backpack',
    category: 'bag',
    color: 'blue',
    description: 'Canvas strap and white mountain sticker.',
    location: 'Library, North Campus',
  };
  const matches = buildMatches([variationLost, variationFound], null, { clean, publicReport });
  assert.equal(matches.length, 1);
  assert.equal(matches[0].strength, 'Strong lead');
  assert.ok(matches[0].reasons.includes('Item names normalize to the same description'));
  assert.ok(matches[0].reasons.includes('Colour is consistent'));
  assert.ok(matches[0].reasons.includes('Locations overlap'));
});

test('does not treat generic category, colour, location, and date overlap as a match', () => {
  const genericLost = {
    ...lost,
    id: 'lost-generic',
    item: 'Black backpack',
    description: 'A black bag was lost.',
  };
  const genericFound = {
    ...found,
    id: 'found-generic',
    item: 'Black tote',
    description: 'A black bag was handed in.',
  };
  assert.deepEqual(buildMatches([genericLost, genericFound], null, { clean, publicReport }), []);
});

test('rejects conflicting category or colour even when report wording overlaps', () => {
  const categoryConflict = { ...found, id: 'found-category-conflict', category: 'Electronics' };
  const colorConflict = { ...found, id: 'found-colour-conflict', color: 'Red' };
  assert.deepEqual(buildMatches([lost, categoryConflict], null, { clean, publicReport }), []);
  assert.deepEqual(buildMatches([lost, colorConflict], null, { clean, publicReport }), []);
});

test('keeps strong text leads with location or date conflicts cautious rather than certain', () => {
  const distantFound = {
    ...found,
    id: 'found-distant',
    location: 'Transit station',
    date: '2026-12-01',
  };
  const matches = buildMatches([lost, distantFound], null, { clean, publicReport });
  assert.equal(matches.length, 1);
  assert.ok(matches[0].cautions.includes('Locations differ; reviewers should confirm movement or handover context.'));
  assert.ok(matches[0].cautions.includes('Report dates are more than two weeks apart.'));
});

test('does not turn missing values into confirmation and reports missing evidence as caution', () => {
  const incompleteFound = {
    ...found,
    id: 'found-incomplete',
    color: '',
    location: '',
    date: '',
  };
  const matches = buildMatches([lost, incompleteFound], null, { clean, publicReport });
  assert.equal(matches.length, 1);
  assert.deepEqual(matches[0].cautions, [
    'One report is missing a colour.',
    'One report is missing a location.',
    'One report has no usable date.',
  ]);
});

test('uses stable explanations without returning private text details or a probability claim', () => {
  const matches = buildMatches([lost, found], null, { clean, publicReport });
  assert.equal(matches.length, 1);
  assert.ok(matches[0].reasons.includes('Same item category'));
  assert.ok(matches[0].reasons.some((reason) => /distinctive report details overlap/.test(reason)));
  assert.equal(matches[0].reasons.some((reason) => /mountain|patch/i.test(reason)), false);
  assert.equal(matches[0].limitations.includes('does not examine images'), true);
  assert.equal(matches[0].limitations.includes('estimate ownership probability'), true);
});
