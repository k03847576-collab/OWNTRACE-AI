import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  detectCategoryFromLabels,
  isImageLabelMatchingCategory,
} from '../shared/item-categories.js';
import { validatePhotoCategory } from '../server/services/vision-validator.js';

test('detectCategoryFromLabels correctly classifies visual labels into platform categories', () => {
  // Spectacles / Glasses -> Accessories
  assert.equal(detectCategoryFromLabels(['sunglasses, dark glasses, shades'])?.detectedCategory, 'Accessories');
  assert.equal(detectCategoryFromLabels(['eyeglasses, spectacles, specs'])?.detectedCategory, 'Accessories');
  assert.equal(detectCategoryFromLabels(['sunglass'])?.detectedCategory, 'Accessories');

  // Electronics
  assert.equal(detectCategoryFromLabels(['cellular telephone, mobile phone'])?.detectedCategory, 'Electronics');
  assert.equal(detectCategoryFromLabels(['laptop, laptop computer'])?.detectedCategory, 'Electronics');

  // Bags
  assert.equal(detectCategoryFromLabels(['backpack, back pack, bookbag'])?.detectedCategory, 'Bags');
  assert.equal(detectCategoryFromLabels(['handbag, pocketbook, purse'])?.detectedCategory, 'Bags');

  // Wallets
  assert.equal(detectCategoryFromLabels(['wallet, billfold, notecase'])?.detectedCategory, 'Wallets');

  // Documents
  assert.equal(detectCategoryFromLabels(['passport'])?.detectedCategory, 'Documents');
  assert.equal(detectCategoryFromLabels(['envelope'])?.detectedCategory, 'Documents');
});

test('isImageLabelMatchingCategory validates and rejects mismatched photo labels', () => {
  // User's specific scenario: Spectacles uploaded with Documents or Bags
  const spectaclesResult1 = isImageLabelMatchingCategory(['eyeglasses, spectacles, specs'], 'Documents');
  assert.equal(spectaclesResult1.valid, false);
  assert.equal(spectaclesResult1.detectedCategory, 'Accessories');
  assert.equal(spectaclesResult1.message, 'Uploaded photo is not valid as category Documents.');

  const spectaclesResult2 = isImageLabelMatchingCategory(['sunglasses, dark glasses, shades'], 'Bags');
  assert.equal(spectaclesResult2.valid, false);
  assert.equal(spectaclesResult2.detectedCategory, 'Accessories');
  assert.equal(spectaclesResult2.message, 'Uploaded photo is not valid as category Bags.');

  // Spectacles uploaded with Accessories -> Valid
  const spectaclesValid = isImageLabelMatchingCategory(['eyeglasses, spectacles, specs'], 'Accessories');
  assert.equal(spectaclesValid.valid, true);

  // Phone with Electronics -> Valid
  const phoneValid = isImageLabelMatchingCategory(['cellular telephone, mobile phone'], 'Electronics');
  assert.equal(phoneValid.valid, true);

  // Phone with Clothing -> Invalid
  const phoneInvalid = isImageLabelMatchingCategory(['cellular telephone, mobile phone'], 'Clothing');
  assert.equal(phoneInvalid.valid, false);
  assert.equal(phoneInvalid.message, 'Uploaded photo is not valid as category Clothing.');

  // Category "Other" accepts any object
  const otherAccepts = isImageLabelMatchingCategory(['sunglasses'], 'Other');
  assert.equal(otherAccepts.valid, true);
});

test('validatePhotoCategory rejects mismatched items and accepts matching items', async () => {
  // Reject spectacles under Documents
  const res1 = await validatePhotoCategory({
    labels: ['eyeglasses, spectacles, specs'],
    category: 'Documents',
    item: 'ID Card',
  });
  assert.equal(res1.valid, false);
  assert.equal(res1.message, 'Uploaded photo is not valid as category Documents.');

  // Reject spectacles under Bags
  const res2 = await validatePhotoCategory({
    labels: ['sunglasses, dark glasses, shades'],
    category: 'Bags',
    item: 'Handbag',
  });
  assert.equal(res2.valid, false);
  assert.equal(res2.message, 'Uploaded photo is not valid as category Bags.');

  // Accept spectacles under Accessories
  const res3 = await validatePhotoCategory({
    labels: ['eyeglasses, spectacles, specs'],
    category: 'Accessories',
    item: 'Spectacles',
  });
  assert.equal(res3.valid, true);
});
