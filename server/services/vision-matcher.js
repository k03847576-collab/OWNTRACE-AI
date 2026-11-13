import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';
import { CATEGORY_ITEMS } from '../../shared/item-categories.js';

// In-memory cache for visual match analysis (1-hour TTL)
const visionMatchCache = new Map();
const CACHE_TTL_MS = 1000 * 60 * 60;

/**
 * Clears cached visual match assessments.
 * If reportId is provided, clears entries referencing that report.
 */
export function clearVisionMatchCache(reportId = null) {
  if (!reportId) {
    visionMatchCache.clear();
    return;
  }
  for (const [key] of visionMatchCache.entries()) {
    if (key.includes(reportId)) {
      visionMatchCache.delete(key);
    }
  }
}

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

// =========================================================================
// COMPUTER VISION & PERCEPTUAL IMAGE PROCESSING
// =========================================================================

/**
 * Computes a SHA-256 cryptographic digest of an image buffer.
 */
export function computeImageSha256(buffer) {
  if (!buffer || !Buffer.isBuffer(buffer)) return null;
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

/**
 * Safely decodes a JPEG or PNG image buffer into raw RGBA pixel data.
 */
export function decodeImageSafe(buffer, mimetype = '') {
  if (!buffer || !Buffer.isBuffer(buffer) || buffer.length < 16) return null;

  const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8;
  const isPng = buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;

  if (isJpeg || mimetype.includes('jpeg') || mimetype.includes('jpg')) {
    try {
      const decoded = jpeg.decode(buffer, { useTArray: true, maxMemoryUsageInMB: 64 });
      if (decoded && decoded.width > 0 && decoded.height > 0 && decoded.data) {
        return {
          width: decoded.width,
          height: decoded.height,
          data: decoded.data,
          format: 'jpeg',
        };
      }
    } catch {
      // Fallback
    }
  }

  if (isPng || mimetype.includes('png')) {
    try {
      const png = PNG.sync.read(buffer);
      if (png && png.width > 0 && png.height > 0 && png.data) {
        return {
          width: png.width,
          height: png.height,
          data: png.data,
          format: 'png',
        };
      }
    } catch {
      // Fallback
    }
  }

  return null;
}

/**
 * Computes perceptual visual features: dHash (gradient difference hash),
 * aHash (average luminance hash), 3D color histogram, and quality metrics.
 */
export function computeImageFeatures(decoded) {
  if (!decoded || !decoded.data) return null;
  const { width, height, data } = decoded;
  const totalPixels = width * height;
  if (totalPixels <= 0) return null;

  const aspectRatio = width / height;

  // Downsample to 9 cols x 8 rows for gradient difference hash (dHash) & average hash (aHash)
  const grayGrid = [];
  let sumLum = 0;
  let sumSqLum = 0;

  for (let y = 0; y < 8; y++) {
    const row = [];
    const srcY = Math.min(height - 1, Math.floor((y + 0.5) * (height / 8)));
    for (let x = 0; x < 9; x++) {
      const srcX = Math.min(width - 1, Math.floor((x + 0.5) * (width / 9)));
      const idx = (srcY * width + srcX) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      row.push(lum);
      if (x < 8) {
        sumLum += lum;
        sumSqLum += lum * lum;
      }
    }
    grayGrid.push(row);
  }

  const meanLum = sumLum / 64;
  const variance = Math.max(0, (sumSqLum / 64) - (meanLum * meanLum));
  const contrast = Math.sqrt(variance);

  let dHash = 0n;
  let aHash = 0n;
  let bitPos = 0n;
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      if (grayGrid[y][x] > grayGrid[y][x + 1]) {
        dHash |= (1n << bitPos);
      }
      if (grayGrid[y][x] > meanLum) {
        aHash |= (1n << bitPos);
      }
      bitPos++;
    }
  }

  // 64-bin 3D RGB Color Histogram (4 bins per channel)
  const hist = new Float32Array(64);
  const step = Math.max(1, Math.floor(totalPixels / 10000));
  let sampledCount = 0;
  for (let i = 0; i < data.length; i += 4 * step) {
    const rBin = Math.min(3, Math.floor(data[i] / 64));
    const gBin = Math.min(3, Math.floor(data[i + 1] / 64));
    const bBin = Math.min(3, Math.floor(data[i + 2] / 64));
    hist[(rBin << 4) | (gBin << 2) | bBin]++;
    sampledCount++;
  }
  if (sampledCount > 0) {
    for (let i = 0; i < 64; i++) hist[i] /= sampledCount;
  }

  return {
    width,
    height,
    aspectRatio,
    dHash,
    aHash,
    hist,
    meanLum,
    contrast,
    isPoorQuality: contrast < 10 || meanLum < 12 || meanLum > 245,
  };
}

function hammingDistanceBigInt(h1, h2) {
  let x = h1 ^ h2;
  let dist = 0;
  while (x > 0n) {
    if (x & 1n) dist++;
    x >>= 1n;
  }
  return dist;
}

function histogramIntersection(h1, h2) {
  let sim = 0;
  for (let i = 0; i < 64; i++) {
    sim += Math.min(h1[i], h2[i]);
  }
  return Math.min(1, Math.max(0, sim));
}

/**
 * Compares two extracted image feature sets and produces objective computer vision scores.
 */
export function compareImageFeatures(featA, featB) {
  if (!featA || !featB) return null;

  const dHashDist = hammingDistanceBigInt(featA.dHash, featB.dHash);
  // 0 bits = identical; <=6 bits = visually very close; >=28 bits = different structure
  const dHashSim = Math.max(0, Math.min(100, Math.round(100 - (dHashDist / 26) * 100)));

  const aHashDist = hammingDistanceBigInt(featA.aHash, featB.aHash);
  const aHashSim = Math.max(0, Math.min(100, Math.round(100 - (aHashDist / 26) * 100)));

  const colorSim = Math.round(histogramIntersection(featA.hist, featB.hist) * 100);

  const arDiff = Math.abs(featA.aspectRatio - featB.aspectRatio);
  const arSim = Math.max(0, Math.min(100, Math.round(100 - arDiff * 45)));

  // Blended visual similarity based on structural gradient, color distribution, and geometry
  const visualSimilarity = Math.min(
    100,
    Math.max(0, Math.round(0.45 * dHashSim + 0.40 * colorSim + 0.05 * aHashSim + 0.10 * arSim))
  );

  return {
    visualSimilarity,
    dHashSim,
    aHashSim,
    colorSim,
    arSim,
    dHashDist,
    isPoorQuality: featA.isPoorQuality || featB.isPoorQuality,
  };
}

// =========================================================================
// ITEM ATTRIBUTE & IDENTITY EVALUATION
// =========================================================================

/**
 * Multi-stage evaluation of item attributes, distinctive marks, location, date, and brand identity.
 */
export function evaluateItemIdentityAttributes(lostReport, foundReport) {
  const lostCombined = `${lostReport.item || ''} ${lostReport.description || ''}`;
  const foundCombined = `${foundReport.item || ''} ${foundReport.description || ''}`;

  const positiveEvidence = [];
  const contradictoryEvidence = [];
  const missingEvidence = [];

  // STAGE 1: Category & Subtype Compatibility (5% Category weight)
  const lostCategory = cleanText(lostReport.category);
  const foundCategory = cleanText(foundReport.category);
  const categoryMatch = Boolean(lostCategory && foundCategory && lostCategory === foundCategory);
  const categoryConflict = Boolean(lostCategory && foundCategory && !categoryMatch);

  const lostSubtype = detectCanonicalSubtype(lostReport.item, lostReport.category);
  const foundSubtype = detectCanonicalSubtype(foundReport.item, foundReport.category);
  const subtypeMatch = Boolean(lostSubtype && foundSubtype && lostSubtype === foundSubtype);
  const subtypeConflict = Boolean(lostSubtype && foundSubtype && lostSubtype !== foundSubtype);

  let categoryCompatibilityScore = 100;
  if (categoryConflict) {
    categoryCompatibilityScore = 0;
    contradictoryEvidence.push(`Incompatible categories: Lost is ${lostReport.category} while Found is ${foundReport.category}`);
  } else if (!lostCategory || !foundCategory) {
    categoryCompatibilityScore = 50;
    missingEvidence.push('One or both reports do not declare a category');
  }

  if (subtypeConflict) {
    contradictoryEvidence.push(`Incompatible item types: Lost is a ${lostSubtype} while Found is a ${foundSubtype}`);
  } else if (subtypeMatch) {
    const formatted = lostSubtype.charAt(0).toUpperCase() + lostSubtype.slice(1);
    positiveEvidence.push(`Item subtype aligns: Both specify a ${formatted}`);
  }

  // STAGE 2: Brand and Model Comparison (15% Brand weight)
  const lostBrand = getCanonicalBrand(lostCombined);
  const foundBrand = getCanonicalBrand(foundCombined);
  const brandConflict = Boolean(lostBrand && foundBrand && lostBrand !== foundBrand);
  const brandMatch = Boolean(lostBrand && foundBrand && lostBrand === foundBrand);

  let brandCompatibilityScore = 70; // Non-punitive neutral baseline for generic/unbranded items
  if (brandConflict) {
    brandCompatibilityScore = 0;
    contradictoryEvidence.push(`Brand contradiction: Lost specifies ${lostBrand.toUpperCase()} while Found specifies ${foundBrand.toUpperCase()}`);
  } else if (brandMatch) {
    brandCompatibilityScore = 100;
    positiveEvidence.push(`Brand confirmed: Both specify ${lostBrand.toUpperCase()}`);
  } else if (foundBrand && !lostBrand) {
    brandCompatibilityScore = 50;
    missingEvidence.push(`Lost report does not specify a brand (found item is ${foundBrand.toUpperCase()})`);
  } else if (lostBrand && !foundBrand) {
    brandCompatibilityScore = 50;
    missingEvidence.push(`Found report does not specify a brand (lost item was ${lostBrand.toUpperCase()})`);
  } else {
    // Both unbranded
    brandCompatibilityScore = 70;
    missingEvidence.push('Neither report specifies a brand or model (unbranded item)');
  }

  // STAGE 3: Color and Appearance
  const lostColor = cleanText(lostReport.color);
  const foundColor = cleanText(foundReport.color);
  let colorMatch = false;
  let colorConflict = false;

  if (lostColor && foundColor) {
    if (lostColor === foundColor || lostColor.includes(foundColor) || foundColor.includes(lostColor)) {
      colorMatch = true;
      positiveEvidence.push(`Color matches: Both describe ${lostColor}`);
    } else {
      colorConflict = true;
      contradictoryEvidence.push(`Color mismatch: Lost specifies ${lostColor} while Found specifies ${foundColor}`);
    }
  } else {
    missingEvidence.push('One or both reports do not declare a color');
  }

  // STAGE 4: Item Name Alignment
  const cleanItemA = cleanText(lostReport.item);
  const cleanItemB = cleanText(foundReport.item);
  const sameItemName = Boolean(cleanItemA && cleanItemB && (cleanItemA === cleanItemB || cleanItemA.includes(cleanItemB) || cleanItemB.includes(cleanItemA)));

  if (sameItemName) {
    positiveEvidence.push(`Item names align: "${lostReport.item}" and "${foundReport.item}"`);
  }

  // STAGE 5: Distinctive Physical Features
  const lostDistinctive = extractDistinctiveFeatures(lostCombined);
  const foundDistinctive = extractDistinctiveFeatures(foundCombined);
  const sharedDistinctive = lostDistinctive.filter((f) => foundDistinctive.includes(f));

  if (sharedDistinctive.length > 0) {
    positiveEvidence.push(`Distinctive physical markers match: ${sharedDistinctive.join(', ')}`);
  } else {
    if (lostDistinctive.length === 0 && foundDistinctive.length === 0) {
      missingEvidence.push('No distinctive physical features (scratches, stickers, wear, custom case) declared in text');
    } else if (lostDistinctive.length > 0) {
      missingEvidence.push(`Lost report declared distinctive features (${lostDistinctive.join(', ')}), but found report did not mention them`);
    } else {
      missingEvidence.push(`Found report notes distinctive features (${foundDistinctive.join(', ')}), but lost report did not mention them`);
    }
  }

  // STAGE 6: Location Compatibility (10% weight)
  const locationA = cleanText(lostReport.location);
  const locationB = cleanText(foundReport.location);
  let locationCompatibility = 0;
  if (locationA && locationB) {
    const locOverlap = locationA.split(' ').filter((w) => w.length > 3 && locationB.includes(w));
    if (locationA === locationB || locOverlap.length >= 2) {
      locationCompatibility = 100;
      positiveEvidence.push(`Location matches: Both reports specify ${lostReport.location}`);
    } else if (locOverlap.length === 1) {
      locationCompatibility = 70;
      positiveEvidence.push(`Location proximity: Reports share location context (${locOverlap[0]})`);
    } else {
      locationCompatibility = 10;
      missingEvidence.push(`Locations differ: "${lostReport.location}" vs "${foundReport.location}"`);
    }
  } else if (locationA || locationB) {
    locationCompatibility = 50; // Partial neutral credit if only one is specified
    missingEvidence.push('One report is missing location details');
  } else {
    locationCompatibility = 0; // Both missing
    missingEvidence.push('Location details not provided');
  }

  // STAGE 7: Date Compatibility (10% weight)
  const lostDate = Date.parse(`${String(lostReport.date || '').slice(0, 10)}T00:00:00Z`);
  const foundDate = Date.parse(`${String(foundReport.date || '').slice(0, 10)}T00:00:00Z`);
  let dateCompatibility = 0;
  if (!Number.isNaN(lostDate) && !Number.isNaN(foundDate)) {
    const daysApart = Math.abs(lostDate - foundDate) / 86_400_000;
    if (daysApart <= 2) {
      dateCompatibility = 100;
      positiveEvidence.push(`Dates align closely: Within ${Math.round(daysApart)} day(s)`);
    } else if (daysApart <= 7) {
      dateCompatibility = 80;
      positiveEvidence.push('Dates align: Within 1 week');
    } else if (daysApart <= 14) {
      dateCompatibility = 50;
      positiveEvidence.push('Dates within 2 weeks');
    } else if (daysApart <= 30) {
      dateCompatibility = 20;
      missingEvidence.push(`Dates are ${Math.round(daysApart)} days apart`);
    } else {
      dateCompatibility = 0;
      missingEvidence.push(`Dates are ${Math.round(daysApart)} days apart (>30 days)`);
    }
  } else if (!Number.isNaN(lostDate) || !Number.isNaN(foundDate)) {
    dateCompatibility = 50;
    missingEvidence.push('One report is missing date details');
  } else {
    dateCompatibility = 0;
    missingEvidence.push('Date details not provided');
  }

  // Calculate Attribute Similarity (20% weight, 0-100 scale)
  let attrScore = 0;
  if (!categoryConflict && !subtypeConflict) {
    if (subtypeMatch) attrScore += 55;
    else attrScore += 30;

    if (sameItemName) attrScore += 25;
    else attrScore += 15;

    if (colorMatch) attrScore += 20;
    else if (!lostColor || !foundColor) attrScore += 10;
  }
  const attributeSimilarity = Math.min(100, Math.max(0, attrScore));

  return {
    categoryMatch,
    categoryConflict,
    categoryCompatibilityScore,
    subtypeMatch,
    subtypeConflict,
    lostSubtype,
    foundSubtype,
    brandMatch,
    brandConflict,
    brandCompatibilityScore,
    lostBrand,
    foundBrand,
    colorMatch,
    colorConflict,
    sameItemName,
    sharedDistinctive,
    lostDistinctive,
    foundDistinctive,
    locationCompatibility,
    dateCompatibility,
    attributeSimilarity,
    positiveEvidence,
    contradictoryEvidence,
    missingEvidence,
  };
}

// =========================================================================
// AI MULTIMODAL VISION INTEGRATIONS
// =========================================================================

/**
 * Analyzes whether an uploaded photograph corresponds to a lost/found report's description
 * using Google Gemini Multimodal Vision API.
 */
async function callGeminiImageToDescription({ buffer, mimetype, imageReport, textReport, apiKey }) {
  const modelsToTry = [
    process.env.GEMINI_MODEL,
    'gemini-2.5-flash',
    'gemini-flash-latest',
  ].filter(Boolean);

  const base64Data = Buffer.isBuffer(buffer) ? buffer.toString('base64') : Buffer.from(buffer).toString('base64');

  const prompt = `You are an expert Forensic Computer Vision and AI Item Verification Specialist for a lost-and-found system.
Your job is to determine whether the uploaded photograph could depict the EXACT SAME PHYSICAL ITEM described in the report.

CRITICAL INSTRUCTIONS:
- Compare the object shown in the photograph with the text report's item name, color, shape, materials, and identifying marks.
- Check for CONTRADICTIONS:
  * Does the photo show a different brand, item category, color, or shape?
  * If yes, add to "contradictoryVisualDetails".
- Check for MATCHING EVIDENCE:
  * Does the photo match the described item subtype, color, material, and distinctive marks?
  * If yes, note them in "matchingDistinctiveMarks".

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

Respond ONLY with valid JSON in this exact structure:
{
  "categoryMatch": true,
  "visualAppearanceSimilarity": 85,
  "physicalIdentityConfidence": 75,
  "detectedObject": "Water Bottle",
  "detectedBrand": "",
  "detectedColor": "Silver",
  "matchingDistinctiveMarks": [],
  "contradictoryVisualDetails": [],
  "missingEvidence": [],
  "visualReason": "Photograph shows a silver water bottle corresponding with report details.",
  "aiRecommendation": "Potential match: Visual appearance aligns with described item."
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
        visualAppearanceSimilarity: typeof parsed.visualAppearanceSimilarity === 'number' ? parsed.visualAppearanceSimilarity : 75,
        physicalIdentityConfidence: typeof parsed.physicalIdentityConfidence === 'number' ? parsed.physicalIdentityConfidence : 65,
        detectedObject: parsed.detectedObject || 'Item',
        detectedBrand: parsed.detectedBrand || '',
        detectedColor: parsed.detectedColor || '',
        matchingDistinctiveMarks: Array.isArray(parsed.matchingDistinctiveMarks) ? parsed.matchingDistinctiveMarks : [],
        contradictoryVisualDetails: Array.isArray(parsed.contradictoryVisualDetails) ? parsed.contradictoryVisualDetails : [],
        missingEvidence: Array.isArray(parsed.missingEvidence) ? parsed.missingEvidence : [],
        visualReason: parsed.visualReason || 'Visual characteristics evaluated against report description.',
        aiRecommendation: parsed.aiRecommendation || 'Visual assessment complete.',
      };
    } catch {
      // Continue
    }
  }

  return null;
}

/**
 * Compares two uploaded photographs directly using Gemini Multimodal Vision.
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
- Carefully examine both images side-by-side:
  1. Object shape, contours, material, color, and finish.
  2. Distinctive physical markers: lid design, handles, wear patterns, logos, stickers, scratches, case.
  3. Contradictions: different shape, different lid/closure, different color, different brand/model.
- If both photographs show the same physical object or visually identical item with matching characteristics:
  * "visualAppearanceSimilarity" should be 85 to 100.
  * "physicalIdentityConfidence" should be 75 to 95.
- If they show DIFFERENT items of the same general type (e.g. two completely different phones or different water bottles):
  * "visualAppearanceSimilarity" should reflect general similarity (e.g. 40 to 60).
  * "physicalIdentityConfidence" should be LOW (15 to 40).
- If categories or item types are incompatible:
  * "categoryMatch" must be false.

Respond ONLY with valid JSON in this exact structure:
{
  "categoryMatch": true,
  "visualAppearanceSimilarity": 92,
  "physicalIdentityConfidence": 85,
  "objectType": "Water Bottle",
  "matchingDistinctiveMarks": ["Matching silver stainless-steel finish", "Identical black screw cap lid"],
  "contradictoryVisualDetails": [],
  "missingEvidence": [],
  "visualReason": "Both images show visually identical silver stainless-steel water bottles with matching black lids and contours.",
  "aiRecommendation": "Very strong candidate match: High visual and structural resemblance."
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
        visualAppearanceSimilarity: typeof parsed.visualAppearanceSimilarity === 'number' ? parsed.visualAppearanceSimilarity : 80,
        physicalIdentityConfidence: typeof parsed.physicalIdentityConfidence === 'number' ? parsed.physicalIdentityConfidence : 70,
        objectType: parsed.objectType || 'Item',
        matchingDistinctiveMarks: Array.isArray(parsed.matchingDistinctiveMarks) ? parsed.matchingDistinctiveMarks : [],
        contradictoryVisualDetails: Array.isArray(parsed.contradictoryVisualDetails) ? parsed.contradictoryVisualDetails : [],
        missingEvidence: Array.isArray(parsed.missingEvidence) ? parsed.missingEvidence : [],
        visualReason: parsed.visualReason || 'Direct visual comparison evaluated.',
        aiRecommendation: parsed.aiRecommendation || 'Visual comparison complete.',
      };
    } catch {
      // Continue
    }
  }

  return null;
}

// =========================================================================
// SCORING ENGINE AND MATCH CLASSIFICATION
// =========================================================================

/**
 * Calculates overall match score using the evidence-based 6-component scoring formula:
 * 1. Visual object & distinctive feature similarity: 40%
 * 2. Item attributes & description: 20%
 * 3. Brand/model or identifying details: 15%
 * 4. Location compatibility: 10%
 * 5. Date compatibility: 10%
 * 6. Category compatibility: 5%
 * TOTAL: 100%
 */
export function calculateMatchScore({
  visualSimilarity,
  attributeSimilarity,
  brandScore,
  locationScore,
  dateScore,
  categoryScore,
  hasImageAnalysis,
  hasContradiction,
}) {
  if (hasContradiction || categoryScore === 0) {
    return 0;
  }

  // Weightings
  const wVisual = 0.40;
  const wAttributes = 0.20;
  const wBrand = 0.15;
  const wLocation = 0.10;
  const wDate = 0.10;
  const wCategory = 0.05;

  let vScore = visualSimilarity;
  if (vScore === null || vScore === undefined) {
    // If no images are available, assign conservative baseline (30) for unassessed visual dimension
    vScore = 30;
  }

  const rawScore =
    (vScore * wVisual) +
    (attributeSimilarity * wAttributes) +
    (brandScore * wBrand) +
    (locationScore * wLocation) +
    (dateScore * wDate) +
    (categoryScore * wCategory);

  return Math.min(100, Math.max(0, Math.round(rawScore)));
}

/**
 * Maps numerical score and evidence to standard confidence classifications:
 * 90–100: Very Strong Candidate Match
 * 75–89: Strong Candidate Match
 * 55–74: Possible Match — Requires Review
 * Below 55: Weak Candidate / Do Not Recommend as a Strong Match
 */
export function classifyConfidence(score, identityConfidence, isExactDuplicate = false, hasImageAnalysis = true) {
  if (isExactDuplicate) {
    return {
      strength: 'Very Strong Candidate Match',
      recommendation: 'Very strong candidate match: Identical image file and matching report attributes detected.',
    };
  }

  if (!hasImageAnalysis) {
    if (score >= 75) {
      return {
        strength: 'Possible Match — Requires Review',
        recommendation: 'Text and metadata lead: Descriptive details align. Manual review and evidence inspection required.',
      };
    }
    if (score >= 55) {
      return {
        strength: 'Possible Match — Requires Review',
        recommendation: 'Descriptive lead: Partial text and contextual correlation. Review required.',
      };
    }
    return {
      strength: 'Weak Candidate — Do Not Auto-Promote',
      recommendation: 'Weak text lead: Generic similarities only or insufficient identifying evidence.',
    };
  }

  if (score >= 90) {
    return {
      strength: 'Very Strong Candidate Match',
      recommendation: 'Very strong candidate match: Visual appearance, item attributes, and location/date corroborate.',
    };
  }
  if (score >= 75 && (identityConfidence >= 65 || identityConfidence === 0)) {
    return {
      strength: 'Strong Candidate Match',
      recommendation: 'Strong candidate match: Multiple identifying features and visual details align closely.',
    };
  }
  if (score >= 55) {
    return {
      strength: 'Possible Match — Requires Review',
      recommendation: 'Possible match: Moderate attribute and contextual correlation. Manual administrative review required.',
    };
  }
  return {
    strength: 'Weak Candidate — Do Not Auto-Promote',
    recommendation: 'Weak candidate: Generic product resemblance or insufficient identifying evidence.',
  };
}

// =========================================================================
// MAIN VISUAL ANALYSIS ENTRY POINT
// =========================================================================

/**
 * Main entry point to perform AI multimodal, exact duplicate, and computer vision
 * matching on a candidate pair.
 */
export async function analyzeMatchVisuals({ lostReport, foundReport, getImageBuffer, apiKey: rawKey = null }) {
  const lostImgPath = lostReport.images?.[0] || lostReport.image || '';
  const foundImgPath = foundReport.images?.[0] || foundReport.image || '';
  const hasLostImg = Boolean(lostImgPath);
  const hasFoundImg = Boolean(foundImgPath);

  // Freshness signature ensures cache invalidates immediately if report content/location/date updates
  const lostStamp = lostReport.updatedAt || `${lostReport.item}_${lostReport.location}_${lostReport.date}_${lostReport.description}`;
  const foundStamp = foundReport.updatedAt || `${foundReport.item}_${foundReport.location}_${foundReport.date}_${foundReport.description}`;
  const cacheKey = `${lostReport.id}_${foundReport.id}_${lostImgPath}_${foundImgPath}_${lostStamp}_${foundStamp}`;

  const cached = visionMatchCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    return cached.result;
  }

  const apiKey = resolveApiKey(rawKey);

  // Pre-evaluate attributes
  const evalAttrs = evaluateItemIdentityAttributes(lostReport, foundReport);

  // Hard contradiction check (Incompatible category, conflicting brand, conflicting subtype, conflicting color)
  if (evalAttrs.categoryConflict || evalAttrs.subtypeConflict || evalAttrs.brandConflict || evalAttrs.colorConflict) {
    const result = {
      hasImageAnalysis: hasLostImg || hasFoundImg,
      categoryCompatibility: 'Incompatible',
      attributeSimilarity: 0,
      visualAppearanceSimilarity: 0,
      physicalIdentityConfidence: 0,
      locationCompatibility: evalAttrs.locationCompatibility,
      dateCompatibility: evalAttrs.dateCompatibility,
      isExactImageDuplicate: false,
      imageDuplicateMetric: null,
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

  // Load image buffers if available
  let imgA = null;
  let imgB = null;
  if (getImageBuffer) {
    try {
      if (lostImgPath && foundImgPath) {
        [imgA, imgB] = await Promise.all([
          getImageBuffer(lostImgPath),
          getImageBuffer(foundImgPath),
        ]);
      } else if (lostImgPath) {
        imgA = await getImageBuffer(lostImgPath);
      } else if (foundImgPath) {
        imgB = await getImageBuffer(foundImgPath);
      }
    } catch {
      // Buffer load failure handled below
    }
  }

  const bufA = imgA?.buffer;
  const bufB = imgB?.buffer;

  // -----------------------------------------------------------------------
  // CASE 1: BOTH REPORTS HAVE IMAGES
  // -----------------------------------------------------------------------
  if (hasLostImg && hasFoundImg && bufA && bufB) {
    // 1. Check for Exact Image Duplication (Cryptographic SHA-256 Hash)
    const shaA = computeImageSha256(bufA);
    const shaB = computeImageSha256(bufB);
    const isExactImageDuplicate = Boolean(shaA && shaB && shaA === shaB);

    if (isExactImageDuplicate) {
      const positiveEvidence = [
        ...evalAttrs.positiveEvidence,
        'Exact image duplicate detected: Identical image file uploaded to both reports (100% duplicate match).',
      ];
      const cautions = [
        'Exact image duplicate uploaded: Corroborates identical report submission, but does not independently establish ownership.',
      ];

      const visualSimilarity = 100;
      const physicalIdentityConfidence = 95;

      const score = calculateMatchScore({
        visualSimilarity,
        attributeSimilarity: evalAttrs.attributeSimilarity,
        brandScore: evalAttrs.brandCompatibilityScore,
        locationScore: evalAttrs.locationCompatibility,
        dateScore: evalAttrs.dateCompatibility,
        categoryScore: evalAttrs.categoryCompatibilityScore,
        hasImageAnalysis: true,
        hasContradiction: false,
      });

      const { strength, recommendation } = classifyConfidence(score, physicalIdentityConfidence, true);

      const result = {
        hasImageAnalysis: true,
        mode: 'exact-image-duplicate',
        categoryCompatibility: 'Compatible',
        attributeSimilarity: evalAttrs.attributeSimilarity,
        visualAppearanceSimilarity: 100,
        physicalIdentityConfidence: 95,
        locationCompatibility: evalAttrs.locationCompatibility,
        dateCompatibility: evalAttrs.dateCompatibility,
        isExactImageDuplicate: true,
        imageDuplicateMetric: 100,
        score,
        strength,
        positiveEvidence,
        contradictoryEvidence: evalAttrs.contradictoryEvidence,
        missingEvidence: evalAttrs.missingEvidence,
        aiRecommendation: recommendation,
        reason: 'Identical photograph uploaded to both reports.',
        details: positiveEvidence,
        cautions,
      };

      visionMatchCache.set(cacheKey, { result, timestamp: Date.now() });
      return result;
    }

    // 2. Pure JavaScript Computer Vision Analysis (Perceptual Hashing & Color Histogram)
    const decodedA = decodeImageSafe(bufA, imgA.mimetype);
    const decodedB = decodeImageSafe(bufB, imgB.mimetype);
    let cvResult = null;

    if (decodedA && decodedB) {
      const featA = computeImageFeatures(decodedA);
      const featB = computeImageFeatures(decodedB);
      if (featA && featB) {
        cvResult = compareImageFeatures(featA, featB);
      }
    }

    // 3. Gemini Multimodal Vision API (if API Key provided)
    let geminiResult = null;
    if (apiKey) {
      try {
        geminiResult = await callGeminiImageToImage({
          bufferA: bufA,
          mimetypeA: imgA.mimetype,
          bufferB: bufB,
          mimetypeB: imgB.mimetype,
          lostReport,
          foundReport,
          apiKey,
        });
      } catch {
        // Fallback to computer vision result
      }
    }

    // Synthesize visual comparison
    let visualAppearanceSimilarity = 50;
    let physicalIdentityConfidence = 25;
    const positiveEvidence = [...evalAttrs.positiveEvidence];
    const contradictoryEvidence = [...evalAttrs.contradictoryEvidence];
    const missingEvidence = [...evalAttrs.missingEvidence];

    if (cvResult) {
      visualAppearanceSimilarity = cvResult.visualSimilarity;

      if (cvResult.visualSimilarity >= 85) {
        positiveEvidence.push(`High visual appearance similarity (${cvResult.visualSimilarity}%): Color distribution and object contours align closely.`);
        physicalIdentityConfidence = evalAttrs.sharedDistinctive.length >= 1
          ? Math.min(95, Math.max(80, cvResult.visualSimilarity))
          : Math.min(90, Math.max(70, Math.round(cvResult.visualSimilarity * 0.90)));
      } else if (cvResult.visualSimilarity >= 65) {
        positiveEvidence.push(`Moderate visual resemblance (${cvResult.visualSimilarity}%): General shape and color profile match.`);
        physicalIdentityConfidence = evalAttrs.sharedDistinctive.length >= 1 ? 75 : 45;
      } else {
        missingEvidence.push(`Visual appearance difference detected (similarity ${cvResult.visualSimilarity}%).`);
        physicalIdentityConfidence = Math.min(30, Math.round(cvResult.visualSimilarity * 0.40));
      }

      if (cvResult.isPoorQuality) {
        missingEvidence.push('Uploaded image has low contrast or blur; visual inspection recommended.');
      }
    } else {
      // Decode fallback for synthetic / test buffers
      if (evalAttrs.sharedDistinctive.length >= 1) {
        visualAppearanceSimilarity = 85;
        physicalIdentityConfidence = 80;
      } else {
        visualAppearanceSimilarity = 50;
        physicalIdentityConfidence = 25;
      }
    }

    if (geminiResult) {
      // Merge Gemini insights
      visualAppearanceSimilarity = Math.round(
        cvResult ? (cvResult.visualSimilarity * 0.5 + geminiResult.visualAppearanceSimilarity * 0.5) : geminiResult.visualAppearanceSimilarity
      );
      physicalIdentityConfidence = Math.round(
        cvResult ? (physicalIdentityConfidence * 0.4 + geminiResult.physicalIdentityConfidence * 0.6) : geminiResult.physicalIdentityConfidence
      );

      for (const m of geminiResult.matchingDistinctiveMarks) {
        if (!positiveEvidence.includes(m)) positiveEvidence.push(m);
      }
      for (const c of geminiResult.contradictoryVisualDetails) {
        if (!contradictoryEvidence.includes(c)) contradictoryEvidence.push(c);
      }
      for (const miss of geminiResult.missingEvidence) {
        if (!missingEvidence.includes(miss)) missingEvidence.push(miss);
      }
    }

    const score = calculateMatchScore({
      visualSimilarity: visualAppearanceSimilarity,
      attributeSimilarity: evalAttrs.attributeSimilarity,
      brandScore: evalAttrs.brandCompatibilityScore,
      locationScore: evalAttrs.locationCompatibility,
      dateScore: evalAttrs.dateCompatibility,
      categoryScore: evalAttrs.categoryCompatibilityScore,
      hasImageAnalysis: true,
      hasContradiction: contradictoryEvidence.length > 0 && contradictoryEvidence.some((c) => c.includes('contradiction') || c.includes('Incompatible')),
    });

    const { strength, recommendation } = classifyConfidence(score, physicalIdentityConfidence, false);

    const result = {
      hasImageAnalysis: true,
      mode: 'image-to-image',
      categoryCompatibility: 'Compatible',
      attributeSimilarity: evalAttrs.attributeSimilarity,
      visualAppearanceSimilarity,
      physicalIdentityConfidence,
      locationCompatibility: evalAttrs.locationCompatibility,
      dateCompatibility: evalAttrs.dateCompatibility,
      isExactImageDuplicate: false,
      imageDuplicateMetric: null,
      score,
      strength,
      positiveEvidence,
      contradictoryEvidence,
      missingEvidence,
      aiRecommendation: geminiResult?.aiRecommendation || recommendation,
      reason: geminiResult?.visualReason || positiveEvidence[0] || 'Visual object comparison evaluated.',
      details: [...positiveEvidence, ...contradictoryEvidence],
    };

    visionMatchCache.set(cacheKey, { result, timestamp: Date.now() });
    return result;
  }

  // -----------------------------------------------------------------------
  // CASE 2: ONE REPORT HAS AN IMAGE, THE OTHER HAS A DESCRIPTION
  // -----------------------------------------------------------------------
  if ((hasLostImg || hasFoundImg) && (bufA || bufB)) {
    const targetBuf = bufA || bufB;
    const targetMime = imgA?.mimetype || imgB?.mimetype || 'image/jpeg';
    const imageReport = hasLostImg ? lostReport : foundReport;
    const textReport = hasLostImg ? foundReport : lostReport;

    let geminiResult = null;
    if (apiKey && targetBuf) {
      try {
        geminiResult = await callGeminiImageToDescription({
          buffer: targetBuf,
          mimetype: targetMime,
          imageReport,
          textReport,
          apiKey,
        });
      } catch {
        // Fallback
      }
    }

    const positiveEvidence = [...evalAttrs.positiveEvidence];
    const contradictoryEvidence = [...evalAttrs.contradictoryEvidence];
    const missingEvidence = [
      ...evalAttrs.missingEvidence,
      'One report is missing an uploaded photograph; visual cross-matching is partial.',
    ];

    let visualAppearanceSimilarity = geminiResult ? geminiResult.visualAppearanceSimilarity : (evalAttrs.sharedDistinctive.length >= 1 ? 75 : 30);
    let physicalIdentityConfidence = geminiResult ? geminiResult.physicalIdentityConfidence : (evalAttrs.sharedDistinctive.length >= 1 ? 75 : 25);

    if (geminiResult) {
      for (const m of geminiResult.matchingDistinctiveMarks) {
        if (!positiveEvidence.includes(m)) positiveEvidence.push(m);
      }
      for (const c of geminiResult.contradictoryVisualDetails) {
        if (!contradictoryEvidence.includes(c)) contradictoryEvidence.push(c);
      }
    }

    const score = calculateMatchScore({
      visualSimilarity: geminiResult ? visualAppearanceSimilarity : (evalAttrs.sharedDistinctive.length >= 1 ? 75 : 30),
      attributeSimilarity: evalAttrs.attributeSimilarity,
      brandScore: evalAttrs.brandCompatibilityScore,
      locationScore: evalAttrs.locationCompatibility,
      dateScore: evalAttrs.dateCompatibility,
      categoryScore: evalAttrs.categoryCompatibilityScore,
      hasImageAnalysis: true,
      hasContradiction: contradictoryEvidence.length > 0 && contradictoryEvidence.some((c) => c.includes('contradiction') || c.includes('Incompatible')),
    });

    const { strength, recommendation } = classifyConfidence(score, physicalIdentityConfidence, false, true);

    const result = {
      hasImageAnalysis: true,
      mode: 'image-to-description',
      categoryCompatibility: 'Compatible',
      attributeSimilarity: evalAttrs.attributeSimilarity,
      visualAppearanceSimilarity,
      physicalIdentityConfidence,
      locationCompatibility: evalAttrs.locationCompatibility,
      dateCompatibility: evalAttrs.dateCompatibility,
      isExactImageDuplicate: false,
      imageDuplicateMetric: null,
      score,
      strength,
      positiveEvidence,
      contradictoryEvidence,
      missingEvidence,
      aiRecommendation: geminiResult?.aiRecommendation || recommendation,
      reason: geminiResult?.visualReason || 'Image evaluated against report description.',
      details: [...positiveEvidence, ...contradictoryEvidence],
    };

    visionMatchCache.set(cacheKey, { result, timestamp: Date.now() });
    return result;
  }

  // -----------------------------------------------------------------------
  // CASE 3: NO IMAGES UPLOADED (TEXT-ONLY COMPARISON)
  // -----------------------------------------------------------------------
  const positiveEvidence = [...evalAttrs.positiveEvidence];
  const contradictoryEvidence = [...evalAttrs.contradictoryEvidence];
  const missingEvidence = [
    ...evalAttrs.missingEvidence,
    'No uploaded photographs provided; matching relies on descriptive text and context only.',
  ];

  const score = calculateMatchScore({
    visualSimilarity: null,
    attributeSimilarity: evalAttrs.attributeSimilarity,
    brandScore: evalAttrs.brandCompatibilityScore,
    locationScore: evalAttrs.locationCompatibility,
    dateScore: evalAttrs.dateCompatibility,
    categoryScore: evalAttrs.categoryCompatibilityScore,
    hasImageAnalysis: false,
    hasContradiction: false,
  });

  const identityConfidence = evalAttrs.sharedDistinctive.length >= 1 ? 75 : 0;
  const { strength, recommendation } = classifyConfidence(score, identityConfidence, false, false);

  const result = {
    hasImageAnalysis: false,
    mode: 'text-only',
    categoryCompatibility: 'Compatible',
    attributeSimilarity: evalAttrs.attributeSimilarity,
    visualAppearanceSimilarity: null,
    physicalIdentityConfidence: identityConfidence,
    locationCompatibility: evalAttrs.locationCompatibility,
    dateCompatibility: evalAttrs.dateCompatibility,
    isExactImageDuplicate: false,
    imageDuplicateMetric: null,
    score,
    strength,
    positiveEvidence,
    contradictoryEvidence,
    missingEvidence,
    aiRecommendation: recommendation,
    reason: positiveEvidence[0] || 'Descriptive text comparison evaluated.',
    details: [...positiveEvidence, ...contradictoryEvidence],
  };

  visionMatchCache.set(cacheKey, { result, timestamp: Date.now() });
  return result;
}
