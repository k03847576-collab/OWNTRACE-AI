import fs from 'node:fs';
import path from 'node:path';
import { CATEGORY_ITEMS } from '../../shared/item-categories.js';

// In-memory cache for visual match analysis (1-hour TTL)
const visionMatchCache = new Map();
const CACHE_TTL_MS = 1000 * 60 * 60;

function resolveApiKey(overrideKey) {
  const raw =
    overrideKey ||
    process.env.GEMINI_API_KEY ||
    process.env.AI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    process.env.GOOGLE_GEMINI_API_KEY ||
    '';
  return typeof raw === 'string' ? raw.trim().replace(/^["']|["']$/g, '') : '';
}

export const BRAND_PATTERNS = [
  // Phones & Electronics
  'redmi', 'xiaomi', 'mi', 'poco', 'apple', 'iphone', 'ipad', 'macbook', 'samsung', 'galaxy',
  'google', 'pixel', 'oneplus', 'realme', 'oppo', 'vivo', 'iqoo', 'motorola', 'moto', 'nokia',
  'dell', 'hp', 'lenovo', 'thinkpad', 'acer', 'asus', 'msi', 'sony', 'bose', 'jbl', 'boat',
  'noise', 'boult', 'sennheiser', 'marshall', 'fitbit', 'garmin', 'amazfit',
  // Bags & Apparel
  'wildcraft', 'american tourister', 'skybags', 'samsonite', 'safari', 'vip', 'nike', 'adidas',
  'puma', 'reebok', 'under armour', 'fastrack', 'titan', 'casio', 'fossil', 'timex',
  // Water bottles
  'milton', 'tupperware', 'cello', 'borosil', 'hydro flask', 'camelbak',
];

export const BRAND_FAMILY_MAP = {
  apple: ['apple', 'iphone', 'ipad', 'macbook', 'airpods', 'iwatch'],
  samsung: ['samsung', 'galaxy'],
  xiaomi: ['xiaomi', 'redmi', 'mi', 'poco'],
  google: ['google', 'pixel'],
  oneplus: ['oneplus'],
  oppo: ['oppo'],
  vivo: ['vivo', 'iqoo'],
  realme: ['realme'],
  motorola: ['motorola', 'moto'],
  nokia: ['nokia'],
  dell: ['dell', 'alienware'],
  hp: ['hp', 'hewlett packard', 'pavilion', 'omen'],
  lenovo: ['lenovo', 'thinkpad', 'ideapad', 'legion'],
  asus: ['asus', 'rog', 'zenbook'],
  acer: ['acer', 'predator', 'aspire'],
  sony: ['sony', 'playstation', 'xperia', 'bravia'],
  wildcraft: ['wildcraft'],
  american_tourister: ['american tourister'],
  skybags: ['skybags'],
  samsonite: ['samsonite'],
  nike: ['nike'],
  adidas: ['adidas'],
  puma: ['puma'],
  milton: ['milton'],
  tupperware: ['tupperware'],
  fastrack: ['fastrack'],
  titan: ['titan'],
  casio: ['casio', 'g shock', 'g-shock'],
  fossil: ['fossil'],
};

export const SUBTYPE_MAP = {
  smartphone: ['phone', 'smartphone', 'mobile', 'cellphone', 'cell phone', 'handset', 'iphone', 'android', 'redmi', 'galaxy', 'pixel', 'oneplus'],
  laptop: ['laptop', 'notebook', 'macbook', 'chromebook', 'thinkpad', 'ultrabook', 'pc'],
  tablet: ['tablet', 'ipad', 'tab', 'kindle', 'ereader'],
  backpack: ['backpack', 'bag', 'knapsack', 'rucksack', 'schoolbag', 'bookbag', 'tote', 'duffel'],
  audio: ['earbuds', 'airpods', 'headphones', 'earphones', 'headset', 'buds', 'earbud'],
  bottle: ['bottle', 'flask', 'sipper', 'thermos', 'water bottle', 'tumbler', 'shaker'],
  wallet: ['wallet', 'purse', 'cardholder', 'billfold', 'clutch', 'money clip'],
  keys: ['keys', 'keychain', 'car key', 'bike key', 'key ring', 'fob', 'lanyard', 'key'],
  watch: ['watch', 'smartwatch', 'analog watch', 'digital watch', 'chronograph', 'wrist watch'],
  document: ['id card', 'id', 'passport', 'license', 'driving license', 'aadhar', 'pan card', 'certificate', 'file', 'marksheet', 'card'],
  book: ['book', 'notebook', 'diary', 'textbook', 'novel', 'register', 'journal'],
};

// General descriptors that describe appearance
export const PHYSICAL_DESCRIPTOR_PATTERNS = [
  'camera', 'dual camera', 'triple camera', 'screen', 'cracked', 'scratch', 'scratched',
  'cover', 'case', 'back cover', 'pouch', 'bumper', 'skin',
  'sticker', 'logo', 'patch', 'engraving', 'initial', 'strap', 'zipper', 'lanyard',
  'matte', 'glossy', 'metallic', 'leather', 'canvas', 'transparent', 'clear',
];

// Truly distinctive individual identifying patterns (cracks, damage, unique stickers, specific cases)
export const DISTINCTIVE_PATTERNS = [
  // Damage & Wear
  'cracked screen', 'crack', 'cracked', 'deep scratch', 'scratched screen', 'scratched corner',
  'scratch', 'scratched', 'dent', 'dented', 'broken', 'damaged', 'damage', 'shattered',
  'peeling', 'torn', 'tear', 'chip', 'chipped', 'damaged corner', 'broken corner',
  // Custom Stickers, Patches, Artwork & Markings
  'mountain sticker', 'white mountain sticker', 'white mountain patch', 'mountain patch',
  'sticker', 'stickers', 'patch', 'patches', 'decal', 'decals', 'engraved', 'engraving',
  'initials', 'initial', 'drawing', 'signature', 'logo print', 'custom mark', 'distinctive logo',
  'unique pattern', 'braided pattern', 'monogram', 'embossed',
  // Specific Cases & Accessories
  'blue case', 'blue protective case', 'red case', 'transparent case', 'clear case',
  'silicone case', 'protective case', 'bumper case', 'flip cover', 'leather case',
  'lanyard', 'keychain', 'charm', 'pouch',
];

/**
 * Normalizes text for comparison and removes common artifacts.
 */
export function cleanText(val) {
  return String(val || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/Â·/g, '·')
    .replace(/A·/g, '·')
    .toLowerCase()
    .replace(/[^a-z0-9 ·_-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Extracts recognized brand names from text.
 */
export function extractBrands(text) {
  const cleaned = cleanText(text);
  const found = new Set();
  for (const b of BRAND_PATTERNS) {
    const regex = new RegExp(`\\b${b}\\b`, 'i');
    if (regex.test(cleaned)) {
      found.add(b);
    }
  }
  return [...found];
}

/**
 * Maps a text to its canonical brand family (e.g. "redmi" -> "xiaomi", "galaxy" -> "samsung").
 */
export function getCanonicalBrand(text) {
  const brands = extractBrands(text);
  if (brands.length === 0) return null;
  const rawBrand = brands[0].toLowerCase();
  for (const [canonical, aliases] of Object.entries(BRAND_FAMILY_MAP)) {
    if (aliases.some((alias) => alias === rawBrand || rawBrand.includes(alias) || alias.includes(rawBrand))) {
      return canonical;
    }
  }
  return rawBrand;
}

/**
 * Identifies the canonical physical subtype of an item.
 */
export function detectCanonicalSubtype(itemText, categoryText = '') {
  const combined = cleanText(`${itemText} ${categoryText}`);
  for (const [subtype, terms] of Object.entries(SUBTYPE_MAP)) {
    for (const term of terms) {
      const regex = new RegExp(`\\b${term}s?\\b`, 'i');
      if (regex.test(combined)) {
        return subtype;
      }
    }
  }
  return null;
}

/**
 * Extracts distinctive physical feature descriptors from text.
 */
export function extractDistinctiveFeatures(text) {
  const cleaned = cleanText(text);
  const features = new Set();
  for (const desc of DISTINCTIVE_PATTERNS) {
    const regex = new RegExp(`\\b${desc}\\b`, 'i');
    if (regex.test(cleaned)) {
      features.add(desc);
    }
  }
  return [...features];
}

/**
 * Extracts general physical feature descriptors from text.
 */
export function extractPhysicalFeatures(text) {
  const cleaned = cleanText(text);
  const features = new Set();
  for (const desc of PHYSICAL_DESCRIPTOR_PATTERNS) {
    const regex = new RegExp(`\\b${desc}\\b`, 'i');
    if (regex.test(cleaned)) {
      features.add(desc);
    }
  }
  return [...features];
}

/**
 * Multi-stage evaluation of item attributes, distinctive marks, and brand identity.
 */
export function evaluateItemIdentityAttributes(lostReport, foundReport) {
  const lostCombined = `${lostReport.item || ''} ${lostReport.description || ''}`;
  const foundCombined = `${foundReport.item || ''} ${foundReport.description || ''}`;

  const positiveEvidence = [];
  const contradictoryEvidence = [];
  const missingEvidence = [];

  // STAGE 1: Category & Subtype Compatibility
  const lostCategory = cleanText(lostReport.category);
  const foundCategory = cleanText(foundReport.category);
  const categoryMatch = Boolean(lostCategory && foundCategory && lostCategory === foundCategory);
  const categoryConflict = Boolean(lostCategory && foundCategory && !categoryMatch);

  const lostSubtype = detectCanonicalSubtype(lostReport.item, lostReport.category);
  const foundSubtype = detectCanonicalSubtype(foundReport.item, foundReport.category);
  const subtypeMatch = Boolean(lostSubtype && foundSubtype && lostSubtype === foundSubtype);
  const subtypeConflict = Boolean(lostSubtype && foundSubtype && lostSubtype !== foundSubtype);

  if (categoryConflict) {
    contradictoryEvidence.push(`Incompatible categories: Lost is ${lostReport.category} while Found is ${foundReport.category}`);
  }
  if (subtypeConflict) {
    contradictoryEvidence.push(`Incompatible item types: Lost is a ${lostSubtype} while Found is a ${foundSubtype}`);
  } else if (subtypeMatch) {
    const formatted = lostSubtype.charAt(0).toUpperCase() + lostSubtype.slice(1);
    positiveEvidence.push(`Item subtype aligns: Both specify a ${formatted}`);
  }

  // STAGE 2: Brand and Model Comparison
  const lostBrand = getCanonicalBrand(lostCombined);
  const foundBrand = getCanonicalBrand(foundCombined);
  const brandConflict = Boolean(lostBrand && foundBrand && lostBrand !== foundBrand);
  const brandMatch = Boolean(lostBrand && foundBrand && lostBrand === foundBrand);

  if (brandConflict) {
    contradictoryEvidence.push(`Brand contradiction: Lost specifies ${lostBrand.toUpperCase()} while Found specifies ${foundBrand.toUpperCase()}`);
  } else if (brandMatch) {
    positiveEvidence.push(`Brand confirmed: Both specify ${lostBrand.toUpperCase()}`);
  } else if (foundBrand && !lostBrand) {
    missingEvidence.push(`Lost report does not specify a brand (found item is ${foundBrand.toUpperCase()})`);
  } else if (lostBrand && !foundBrand) {
    missingEvidence.push(`Found report does not specify a brand (lost item was ${lostBrand.toUpperCase()})`);
  } else {
    missingEvidence.push('Neither report specifies a brand or model');
  }

  // STAGE 3: Color and Appearance
  const lostColor = cleanText(lostReport.color);
  const foundColor = cleanText(foundReport.color);
  const commonColors = new Set(['black', 'blue', 'silver', 'white', 'grey', 'gray']);
  let colorMatch = false;
  let colorConflict = false;

  if (lostColor && foundColor) {
    if (lostColor === foundColor || lostColor.includes(foundColor) || foundColor.includes(lostColor)) {
      colorMatch = true;
      if (commonColors.has(lostColor)) {
        positiveEvidence.push(`Color matches: Both describe ${lostColor} (common color)`);
      } else {
        positiveEvidence.push(`Color matches: Both describe distinctive ${lostColor}`);
      }
    } else {
      colorConflict = true;
      contradictoryEvidence.push(`Color mismatch: Lost specifies ${lostColor} while Found specifies ${foundColor}`);
    }
  } else {
    missingEvidence.push('One or both reports do not declare a color');
  }

  // STAGE 4: Distinctive Physical Features
  const lostDistinctive = extractDistinctiveFeatures(lostCombined);
  const foundDistinctive = extractDistinctiveFeatures(foundCombined);
  const sharedDistinctive = lostDistinctive.filter((f) => foundDistinctive.includes(f));

  if (sharedDistinctive.length > 0) {
    positiveEvidence.push(`Distinctive physical markers match: ${sharedDistinctive.join(', ')}`);
  } else {
    if (lostDistinctive.length === 0 && foundDistinctive.length === 0) {
      missingEvidence.push('No distinctive physical features (scratches, stickers, wear, custom case) declared');
    } else if (lostDistinctive.length > 0) {
      missingEvidence.push(`Lost report declared distinctive features (${lostDistinctive.join(', ')}), but found report does not mention them`);
    } else {
      missingEvidence.push(`Found report notes distinctive features (${foundDistinctive.join(', ')}), but lost report did not mention them`);
    }
  }

  // Location and Date Analysis
  const locationA = cleanText(lostReport.location);
  const locationB = cleanText(foundReport.location);
  let locationPoints = 0;
  if (locationA && locationB) {
    const locOverlap = locationA.split(' ').filter((w) => w.length > 3 && locationB.includes(w));
    if (locationA === locationB || locOverlap.length >= 2) {
      locationPoints = 10;
      positiveEvidence.push(`Location matches: Both reports specify ${locationA}`);
    } else if (locOverlap.length === 1) {
      locationPoints = 7;
      positiveEvidence.push(`Location proximity: Reports share location context (${locOverlap[0]})`);
    } else {
      locationPoints = 3;
      missingEvidence.push(`Locations differ: "${lostReport.location}" vs "${foundReport.location}"`);
    }
  } else {
    missingEvidence.push('One or both reports lack location details');
  }

  const lostDate = Date.parse(`${String(lostReport.date || '').slice(0, 10)}T00:00:00Z`);
  const foundDate = Date.parse(`${String(foundReport.date || '').slice(0, 10)}T00:00:00Z`);
  let datePoints = 0;
  if (!Number.isNaN(lostDate) && !Number.isNaN(foundDate)) {
    const daysApart = Math.abs(lostDate - foundDate) / 86_400_000;
    if (daysApart <= 2) {
      datePoints = 5;
      positiveEvidence.push(`Dates align closely: Within ${Math.round(daysApart)} day(s)`);
    } else if (daysApart <= 7) {
      datePoints = 3.5;
      positiveEvidence.push('Dates align: Within 1 week');
    } else if (daysApart <= 14) {
      datePoints = 2;
    } else {
      missingEvidence.push(`Dates are ${Math.round(daysApart)} days apart`);
    }
  }

  // Calculate Attribute Similarity (0-100)
  let attrScore = 0;
  if (!categoryConflict && !subtypeConflict) {
    if (subtypeMatch) attrScore += 35;
    if (brandMatch) attrScore += 35;
    else if (foundBrand || lostBrand) attrScore += 15;
    if (colorMatch) attrScore += (commonColors.has(lostColor) ? 15 : 30);
  }
  const attributeSimilarity = Math.min(100, Math.max(0, attrScore));

  return {
    categoryMatch,
    categoryConflict,
    subtypeMatch,
    subtypeConflict,
    lostSubtype,
    foundSubtype,
    brandMatch,
    brandConflict,
    lostBrand,
    foundBrand,
    colorMatch,
    colorConflict,
    sharedDistinctive,
    lostDistinctive,
    foundDistinctive,
    locationPoints,
    datePoints,
    attributeSimilarity,
    positiveEvidence,
    contradictoryEvidence,
    missingEvidence,
  };
}

/**
 * Analyzes whether an uploaded photograph corresponds to a lost/found report's description
 * using Google Gemini Multimodal Vision API with rigorous identity safeguards.
 */
async function callGeminiImageToDescription({ buffer, mimetype, imageReport, textReport, apiKey }) {
  const modelsToTry = [
    process.env.GEMINI_MODEL,
    'gemini-2.5-flash',
    'gemini-flash-latest',
  ].filter(Boolean);

  const base64Data = Buffer.isBuffer(buffer) ? buffer.toString('base64') : Buffer.from(buffer).toString('base64');

  const prompt = `You are an expert Forensic Computer Vision and AI Item Verification Specialist for a lost-and-found system.
Your job is to determine whether the uploaded photograph could depict the EXACT SAME PHYSICAL ITEM described in the report, or if it is merely another item of the same broad product type.

CRITICAL INSTRUCTIONS:
- Two mobile phones, two black bags, or two wallets from the same brand are NOT automatically the same item!
- You must carefully distinguish between:
  1. Generic Category / Form Factor resemblance (e.g. both are black rectangular smartphones).
  2. Product Model similarity (e.g. both appear to be Redmi Note 12).
  3. Individual Physical Identity (is there evidence—such as distinctive damage, specific wear, stickers, exact case/cover, camera lens layout, unique marks—that proves or strongly suggests it is the EXACT SAME individual unit?).

Report WITH uploaded photograph:
  Role: ${imageReport.type === 'found' ? 'FOUND ITEM' : 'LOST ITEM'}
  Declared Item: "${imageReport.item || 'Not specified'}"
  Declared Category: "${imageReport.category || 'Other'}"
  Declared Color: "${imageReport.color || 'Unspecified'}"
  Description: "${imageReport.description || ''}"

Opposite report to verify against:
  Role: ${textReport.type === 'found' ? 'FOUND ITEM' : 'LOST ITEM'}
  Declared Item: "${textReport.item || 'Not specified'}"
  Declared Category: "${textReport.category || 'Other'}"
  Declared Color: "${textReport.color || 'Unspecified'}"
  Description: "${textReport.description || ''}"

Evaluation Rules:
1. Examine visual features in the photo: exact shape, brand logo/badge, camera count and arrangement, notch/bezel, color shade, scratches, cracks, case/cover, stickers.
2. Check for CONTRADICTIONS:
   - Does the photo show a different brand or model than declared?
   - Does the photo show a different color, shape, or camera module?
   - If there is any contradiction, add to "contradictoryVisualDetails".
3. Check for DISTINCTIVE IDENTIFYING MATCHES:
   - Does the photo show specific wear, scratches, stickers, or case described in the text?
   - If yes, note them in "matchingDistinctiveMarks".
4. Calculate THREE distinct metrics:
   a. "categoryMatch": true or false.
   b. "visualAppearanceSimilarity": 0 to 100 (general visual resemblance of product type).
   c. "physicalIdentityConfidence": 0 to 100 (confidence that this is the EXACT SAME physical unit. NOTE: If the photo only shows a generic item with NO distinctive marks matching the text, physicalIdentityConfidence MUST be between 20 and 45. Never assign 80+ unless distinctive individual features match!).

Respond ONLY with valid JSON in this exact structure:
{
  "categoryMatch": true,
  "visualAppearanceSimilarity": 60,
  "physicalIdentityConfidence": 30,
  "detectedObject": "Smartphone",
  "detectedBrand": "Redmi / Xiaomi",
  "detectedColor": "Black",
  "matchingDistinctiveMarks": [],
  "contradictoryVisualDetails": [],
  "missingEvidence": ["No distinctive scratches, unique case, or serial number visible to prove individual identity"],
  "visualReason": "Photo shows a generic black smartphone matching the broad product category, but lacks distinctive individual physical markers.",
  "aiRecommendation": "Manual review required: generic product appearance only."
}`;

  for (const model of modelsToTry) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { inlineData: { mimeType: mimetype || 'image/jpeg', data: base64Data } },
                { text: prompt },
              ],
            },
          ],
          generationConfig: {
            temperature: 0.1,
            responseMimeType: 'application/json',
          },
        }),
        signal: AbortSignal.timeout(12000),
      });

      if (!res.ok) continue;

      const data = await res.json();
      const parts = data.candidates?.[0]?.content?.parts || [];
      const answerPart = parts.find((p) => p.text && !p.thought) || parts[parts.length - 1];
      const text = answerPart?.text || '';
      if (!text) continue;

      const parsed = JSON.parse(text);
      return {
        success: true,
        categoryMatch: Boolean(parsed.categoryMatch),
        visualAppearanceSimilarity: typeof parsed.visualAppearanceSimilarity === 'number' ? parsed.visualAppearanceSimilarity : 55,
        physicalIdentityConfidence: typeof parsed.physicalIdentityConfidence === 'number' ? parsed.physicalIdentityConfidence : 30,
        detectedObject: parsed.detectedObject || 'Item',
        detectedBrand: parsed.detectedBrand || '',
        detectedColor: parsed.detectedColor || '',
        matchingDistinctiveMarks: Array.isArray(parsed.matchingDistinctiveMarks) ? parsed.matchingDistinctiveMarks : [],
        contradictoryVisualDetails: Array.isArray(parsed.contradictoryVisualDetails) ? parsed.contradictoryVisualDetails : [],
        missingEvidence: Array.isArray(parsed.missingEvidence) ? parsed.missingEvidence : [],
        visualReason: parsed.visualReason || 'Visual characteristics evaluated against report description.',
        aiRecommendation: parsed.aiRecommendation || 'Manual review required before verification.',
      };
    } catch {
      // Continue to next model or fallback
    }
  }

  return null;
}

/**
 * Compares two uploaded photographs directly using Gemini Multimodal Vision
 * with rigorous item identity safeguards.
 */
async function callGeminiImageToImage({ bufferA, mimetypeA, bufferB, mimetypeB, lostReport, foundReport, apiKey }) {
  const modelsToTry = [
    process.env.GEMINI_MODEL,
    'gemini-2.5-flash',
    'gemini-flash-latest',
  ].filter(Boolean);

  const base64A = Buffer.isBuffer(bufferA) ? bufferA.toString('base64') : Buffer.from(bufferA).toString('base64');
  const base64B = Buffer.isBuffer(bufferB) ? bufferB.toString('base64') : Buffer.from(bufferB).toString('base64');

  const prompt = `You are an expert Forensic Computer Vision Specialist comparing two photographs for a lost-and-found matching system.
Image 1: Photo of the LOST item ("${lostReport.item}", Category: "${lostReport.category}", Color: "${lostReport.color}", Description: "${lostReport.description}").
Image 2: Photo of the FOUND item ("${foundReport.item}", Category: "${foundReport.category}", Color: "${foundReport.color}", Description: "${foundReport.description}").

CRITICAL INSTRUCTIONS:
- Two items of the same product type (e.g. two black phones or two backpacks) are NOT the same physical unit unless distinctive physical evidence proves it!
- Carefully examine both images side-by-side:
  1. Brand and Model details: logo placement, camera housing design, ports, dimensions, button positions.
  2. Distinctive physical markers: cracks, scratches, stickers, wear patterns, case/cover design.
  3. Contradictions: different camera module (e.g. 2 lenses vs 3 lenses), different back finish (matte vs glossy), different notch, different color hue, different brand.

Calculate THREE distinct metrics:
a. "categoryMatch": true or false.
b. "visualAppearanceSimilarity": 0 to 100 (general visual resemblance of product type).
c. "physicalIdentityConfidence": 0 to 100 (confidence that Image 1 and Image 2 show the EXACT SAME physical object. If they are just two different units of similar products, physicalIdentityConfidence MUST be low, between 15 and 40. Only assign 80+ if unique scratches, stickers, damage, or identical unique cases match!).

Respond ONLY with valid JSON in this exact structure:
{
  "categoryMatch": true,
  "visualAppearanceSimilarity": 65,
  "physicalIdentityConfidence": 25,
  "objectType": "Smartphone",
  "matchingDistinctiveMarks": [],
  "contradictoryVisualDetails": [],
  "missingEvidence": ["No unique identifying wear patterns or serial numbers"],
  "visualReason": "Both images show black smartphones, but lack distinctive individual markers to confirm identical physical units.",
  "aiRecommendation": "Different physical units or unverified identity; manual review required."
}`;

  for (const model of modelsToTry) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { inlineData: { mimeType: mimetypeA || 'image/jpeg', data: base64A } },
                { inlineData: { mimeType: mimetypeB || 'image/jpeg', data: base64B } },
                { text: prompt },
              ],
            },
          ],
          generationConfig: {
            temperature: 0.1,
            responseMimeType: 'application/json',
          },
        }),
        signal: AbortSignal.timeout(14000),
      });

      if (!res.ok) continue;

      const data = await res.json();
      const parts = data.candidates?.[0]?.content?.parts || [];
      const answerPart = parts.find((p) => p.text && !p.thought) || parts[parts.length - 1];
      const text = answerPart?.text || '';
      if (!text) continue;

      const parsed = JSON.parse(text);
      return {
        success: true,
        categoryMatch: Boolean(parsed.categoryMatch),
        visualAppearanceSimilarity: typeof parsed.visualAppearanceSimilarity === 'number' ? parsed.visualAppearanceSimilarity : 60,
        physicalIdentityConfidence: typeof parsed.physicalIdentityConfidence === 'number' ? parsed.physicalIdentityConfidence : 25,
        objectType: parsed.objectType || 'Item',
        matchingDistinctiveMarks: Array.isArray(parsed.matchingDistinctiveMarks) ? parsed.matchingDistinctiveMarks : [],
        contradictoryVisualDetails: Array.isArray(parsed.contradictoryVisualDetails) ? parsed.contradictoryVisualDetails : [],
        missingEvidence: Array.isArray(parsed.missingEvidence) ? parsed.missingEvidence : [],
        visualReason: parsed.visualReason || 'Direct visual comparison evaluated for physical identity.',
        aiRecommendation: parsed.aiRecommendation || 'Manual review required.',
      };
    } catch {
      // Continue to next model or fallback
    }
  }

  return null;
}

/**
 * Intelligent heuristic visual & semantic evaluation used when API keys are not provided,
 * in demo/mock mode, or when offline.
 *
 * Implements strict evidence calibration:
 * Two items of the same category without distinctive features receive LOW physical identity confidence.
 */
function heuristicVisualSemanticAnalysis(lostReport, foundReport, hasLostImg, hasFoundImg) {
  const evalAttrs = evaluateItemIdentityAttributes(lostReport, foundReport);

  const {
    categoryMatch,
    categoryConflict,
    subtypeMatch,
    subtypeConflict,
    brandMatch,
    brandConflict,
    colorMatch,
    colorConflict,
    sharedDistinctive,
    lostDistinctive,
    foundDistinctive,
    locationPoints,
    datePoints,
    attributeSimilarity,
    positiveEvidence,
    contradictoryEvidence,
    missingEvidence,
  } = evalAttrs;

  // Visual Appearance Similarity (0-100)
  // How closely the items resemble the same product type in appearance
  let appearanceScore = 20;
  if (!categoryConflict && !subtypeConflict) {
    if (subtypeMatch) appearanceScore += 30;
    if (brandMatch) appearanceScore += 20;
    if (colorMatch) appearanceScore += 15;
  }
  const visualAppearanceSimilarity = Math.min(100, Math.max(0, appearanceScore));

  // Physical Identity Confidence (0-100)
  // Is this the EXACT SAME physical individual item?
  let identityConfidence = 0;
  if (categoryConflict || subtypeConflict || brandConflict || colorConflict) {
    identityConfidence = 0;
  } else {
    // If reports share distinctive physical features:
    if (sharedDistinctive.length >= 2) {
      identityConfidence = 88;
    } else if (sharedDistinctive.length === 1) {
      identityConfidence = 76;
    } else {
      // NO distinctive features shared:
      // Even if both are "Black Redmi phones", physical identity confidence is LOW (20-30%)
      if (brandMatch && subtypeMatch) {
        identityConfidence = 35; // Same model family, but millions exist
      } else if (subtypeMatch) {
        identityConfidence = 25; // Both phones, could be any unit
      } else {
        identityConfidence = 15;
      }
    }
  }

  // Calculate Overall Calibrated Score using proposed weights:
  // Distinctive physical features: 30%
  // Image identity evidence: 25%
  // Brand and model: 15%
  // Item subtype and attributes: 10%
  // Color and appearance: 5%
  // Location compatibility: 10%
  // Date compatibility: 5%
  let distinctivePoints = 0;
  if (sharedDistinctive.length >= 2) distinctivePoints = 30;
  else if (sharedDistinctive.length === 1) distinctivePoints = 22;

  let brandPoints = 0;
  if (brandMatch) brandPoints = 15;
  else if (evalAttrs.foundBrand || evalAttrs.lostBrand) brandPoints = 6;

  let subtypePoints = subtypeMatch ? 10 : 0;
  let colorPoints = colorMatch ? 4 : 0;

  // Image identity points (25% max)
  let imagePoints = 0;
  if (hasLostImg || hasFoundImg) {
    imagePoints = Math.round((identityConfidence / 100) * 25);
  } else {
    // Text-only: Scale the remaining 75 points to a fair candidate score
    imagePoints = 0;
  }

  let totalScore = 0;
  if (!categoryConflict && !subtypeConflict && !brandConflict && !colorConflict) {
    if (hasLostImg || hasFoundImg) {
      totalScore = distinctivePoints + imagePoints + brandPoints + subtypePoints + colorPoints + locationPoints + datePoints;
    } else {
      // Text-only normalized:
      const earned = distinctivePoints + brandPoints + subtypePoints + colorPoints + locationPoints + datePoints;
      totalScore = Math.round((earned / 75) * 100);
    }
  }

  totalScore = Math.min(100, Math.max(0, totalScore));

  let strength = 'Weak Candidate';
  let recommendation = 'Weak candidate: Shares broad category or common attributes, but lacks distinctive individual evidence.';

  if (totalScore >= 85 && identityConfidence >= 75) {
    strength = 'Strong Candidate Match';
    recommendation = 'Strong candidate match: Multiple distinctive physical markers and visual details align.';
  } else if (totalScore >= 70) {
    strength = 'Possible Match — Requires Review';
    recommendation = 'Possible match: Moderate attribute and contextual correlation. Human verification required.';
  } else if (totalScore >= 50) {
    strength = 'Weak Candidate — Do Not Auto-Promote';
    recommendation = 'Weak lead: Generic product resemblance only. Lacks distinctive individual physical markers.';
  } else {
    strength = 'Low Confidence Lead';
    recommendation = 'Low confidence: Generic similarities only or insufficient identifying evidence.';
  }

  return {
    categoryCompatibility: categoryConflict ? 'Incompatible' : 'Compatible',
    attributeSimilarity,
    visualAppearanceSimilarity,
    physicalIdentityConfidence: identityConfidence,
    score: totalScore,
    strength,
    positiveEvidence,
    contradictoryEvidence,
    missingEvidence,
    aiRecommendation: recommendation,
    reason: positiveEvidence[0] || 'Attribute and descriptive comparison evaluated.',
    details: [...positiveEvidence, ...contradictoryEvidence],
    isHeuristic: true,
  };
}

/**
 * Main entry point to perform AI multimodal and semantic visual matching on a candidate pair.
 *
 * @param {Object} options
 * @param {Object} options.lostReport
 * @param {Object} options.foundReport
 * @param {Function} options.getImageBuffer - async (imagePath) => { buffer, mimetype }
 * @param {string} [options.apiKey]
 */
export async function analyzeMatchVisuals({ lostReport, foundReport, getImageBuffer, apiKey: rawKey = null }) {
  const lostImgPath = lostReport.images?.[0] || lostReport.image || '';
  const foundImgPath = foundReport.images?.[0] || foundReport.image || '';
  const hasLostImg = Boolean(lostImgPath);
  const hasFoundImg = Boolean(foundImgPath);

  // Cache key
  const cacheKey = `${lostReport.id}_${foundReport.id}_${lostImgPath}_${foundImgPath}`;
  const cached = visionMatchCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    return cached.result;
  }

  const apiKey = resolveApiKey(rawKey);

  // Pre-evaluate attributes
  const evalAttrs = evaluateItemIdentityAttributes(lostReport, foundReport);

  // If hard contradiction exists (category conflict, subtype conflict, brand conflict, color conflict)
  if (evalAttrs.categoryConflict || evalAttrs.subtypeConflict || evalAttrs.brandConflict || evalAttrs.colorConflict) {
    const result = {
      hasImageAnalysis: hasLostImg || hasFoundImg,
      categoryCompatibility: 'Incompatible',
      attributeSimilarity: 0,
      visualAppearanceSimilarity: 0,
      physicalIdentityConfidence: 0,
      score: 0,
      strength: 'Low Confidence Lead',
      positiveEvidence: [],
      contradictoryEvidence: evalAttrs.contradictoryEvidence,
      missingEvidence: evalAttrs.missingEvidence,
      aiRecommendation: `Rejected match: ${evalAttrs.contradictoryEvidence.join('; ')}`,
      reason: evalAttrs.contradictoryEvidence[0] || 'Contradictory attributes detected.',
      details: evalAttrs.contradictoryEvidence,
    };
    visionMatchCache.set(cacheKey, { result, timestamp: Date.now() });
    return result;
  }

  // If both reports have images and an API key is available
  if (hasLostImg && hasFoundImg && apiKey && getImageBuffer) {
    try {
      const [imgA, imgB] = await Promise.all([
        getImageBuffer(lostImgPath),
        getImageBuffer(foundImgPath),
      ]);
      if (imgA?.buffer && imgB?.buffer) {
        const geminiResult = await callGeminiImageToImage({
          bufferA: imgA.buffer,
          mimetypeA: imgA.mimetype,
          bufferB: imgB.buffer,
          mimetypeB: imgB.mimetype,
          lostReport,
          foundReport,
          apiKey,
        });

        if (geminiResult) {
          const positiveEvidence = [...evalAttrs.positiveEvidence, ...geminiResult.matchingDistinctiveMarks];
          const contradictoryEvidence = [...evalAttrs.contradictoryEvidence, ...geminiResult.contradictoryVisualDetails];
          const missingEvidence = [...evalAttrs.missingEvidence, ...geminiResult.missingEvidence];

          // Calibrated composite score
          const distinctivePoints = evalAttrs.sharedDistinctive.length >= 2 ? 30 : evalAttrs.sharedDistinctive.length === 1 ? 22 : 0;
          const imagePoints = Math.round((geminiResult.physicalIdentityConfidence / 100) * 25);
          const brandPoints = evalAttrs.brandMatch ? 15 : (evalAttrs.foundBrand || evalAttrs.lostBrand ? 6 : 0);
          const subtypePoints = evalAttrs.subtypeMatch ? 10 : 0;
          const colorPoints = evalAttrs.colorMatch ? 4 : 0;

          let totalScore = distinctivePoints + imagePoints + brandPoints + subtypePoints + colorPoints + evalAttrs.locationPoints + evalAttrs.datePoints;
          if (contradictoryEvidence.length > 0) totalScore = Math.max(0, totalScore - 20);
          totalScore = Math.min(100, Math.max(0, totalScore));

          let strength = 'Weak Candidate';
          if (totalScore >= 85 && geminiResult.physicalIdentityConfidence >= 75) strength = 'Strong Candidate Match';
          else if (totalScore >= 70) strength = 'Possible Match — Requires Review';
          else if (totalScore >= 50) strength = 'Weak Candidate — Do Not Auto-Promote';
          else strength = 'Low Confidence Lead';

          const result = {
            hasImageAnalysis: true,
            mode: 'image-to-image',
            categoryCompatibility: 'Compatible',
            attributeSimilarity: evalAttrs.attributeSimilarity,
            visualAppearanceSimilarity: geminiResult.visualAppearanceSimilarity,
            physicalIdentityConfidence: geminiResult.physicalIdentityConfidence,
            score: totalScore,
            strength,
            positiveEvidence,
            contradictoryEvidence,
            missingEvidence,
            aiRecommendation: geminiResult.aiRecommendation,
            reason: geminiResult.visualReason,
            details: [...positiveEvidence, ...contradictoryEvidence],
          };
          visionMatchCache.set(cacheKey, { result, timestamp: Date.now() });
          return result;
        }
      }
    } catch {
      // Fallback to heuristic
    }
  }

  // If one report has an image and the other has a description
  const targetImgPath = foundImgPath || lostImgPath;
  const imageReport = foundImgPath ? foundReport : lostReport;
  const textReport = foundImgPath ? lostReport : foundReport;

  if (targetImgPath && apiKey && getImageBuffer) {
    try {
      const imgData = await getImageBuffer(targetImgPath);
      if (imgData?.buffer) {
        const geminiResult = await callGeminiImageToDescription({
          buffer: imgData.buffer,
          mimetype: imgData.mimetype,
          imageReport,
          textReport,
          apiKey,
        });

        if (geminiResult) {
          const positiveEvidence = [...evalAttrs.positiveEvidence, ...geminiResult.matchingDistinctiveMarks];
          const contradictoryEvidence = [...evalAttrs.contradictoryEvidence, ...geminiResult.contradictoryVisualDetails];
          const missingEvidence = [...evalAttrs.missingEvidence, ...geminiResult.missingEvidence];

          const distinctivePoints = evalAttrs.sharedDistinctive.length >= 2 ? 30 : evalAttrs.sharedDistinctive.length === 1 ? 22 : 0;
          const imagePoints = Math.round((geminiResult.physicalIdentityConfidence / 100) * 25);
          const brandPoints = evalAttrs.brandMatch ? 15 : (evalAttrs.foundBrand || evalAttrs.lostBrand ? 6 : 0);
          const subtypePoints = evalAttrs.subtypeMatch ? 10 : 0;
          const colorPoints = evalAttrs.colorMatch ? 4 : 0;

          let totalScore = distinctivePoints + imagePoints + brandPoints + subtypePoints + colorPoints + evalAttrs.locationPoints + evalAttrs.datePoints;
          if (contradictoryEvidence.length > 0) totalScore = Math.max(0, totalScore - 20);
          totalScore = Math.min(100, Math.max(0, totalScore));

          let strength = 'Weak Candidate';
          if (totalScore >= 85 && geminiResult.physicalIdentityConfidence >= 75) strength = 'Strong Candidate Match';
          else if (totalScore >= 70) strength = 'Possible Match — Requires Review';
          else if (totalScore >= 50) strength = 'Weak Candidate — Do Not Auto-Promote';
          else strength = 'Low Confidence Lead';

          const result = {
            hasImageAnalysis: true,
            mode: 'image-to-description',
            categoryCompatibility: 'Compatible',
            attributeSimilarity: evalAttrs.attributeSimilarity,
            visualAppearanceSimilarity: geminiResult.visualAppearanceSimilarity,
            physicalIdentityConfidence: geminiResult.physicalIdentityConfidence,
            score: totalScore,
            strength,
            positiveEvidence,
            contradictoryEvidence,
            missingEvidence,
            aiRecommendation: geminiResult.aiRecommendation,
            reason: geminiResult.visualReason,
            details: [...positiveEvidence, ...contradictoryEvidence],
            detectedObject: geminiResult.detectedObject,
            detectedBrand: geminiResult.detectedBrand,
            detectedColor: geminiResult.detectedColor,
          };
          visionMatchCache.set(cacheKey, { result, timestamp: Date.now() });
          return result;
        }
      }
    } catch {
      // Fallback to heuristic
    }
  }

  // Fallback to deep semantic and heuristic visual analysis
  const heuristic = heuristicVisualSemanticAnalysis(lostReport, foundReport, hasLostImg, hasFoundImg);
  const result = {
    hasImageAnalysis: hasLostImg || hasFoundImg,
    mode: hasLostImg && hasFoundImg ? 'image-to-image' : (hasLostImg || hasFoundImg ? 'image-to-description' : 'semantic-description'),
    categoryCompatibility: heuristic.categoryCompatibility,
    attributeSimilarity: heuristic.attributeSimilarity,
    visualAppearanceSimilarity: heuristic.visualAppearanceSimilarity,
    physicalIdentityConfidence: heuristic.physicalIdentityConfidence,
    score: heuristic.score,
    strength: heuristic.strength,
    positiveEvidence: heuristic.positiveEvidence,
    contradictoryEvidence: heuristic.contradictoryEvidence,
    missingEvidence: heuristic.missingEvidence,
    aiRecommendation: heuristic.aiRecommendation,
    reason: heuristic.reason,
    details: heuristic.details,
  };
  visionMatchCache.set(cacheKey, { result, timestamp: Date.now() });
  return result;
}
