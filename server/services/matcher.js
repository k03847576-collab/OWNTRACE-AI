import {
  detectCanonicalSubtype,
  extractBrands,
  getCanonicalBrand,
  extractPhysicalFeatures,
  extractDistinctiveFeatures,
  analyzeMatchVisuals,
} from './vision-matcher.js';

const TERMINAL_REPORT_STATUSES = new Set(['Recovered', 'Rejected', 'Closed']);

// These terms describe a broad item class or ordinary report wording. They
// cannot, by themselves, establish a useful lead.
const GENERIC_TERMS = new Set([
  'a', 'an', 'and', 'are', 'at', 'been', 'for', 'from', 'had', 'has', 'have', 'here', 'in', 'is', 'it', 'my', 'near', 'of', 'on', 'or', 'that', 'the', 'there', 'this', 'to', 'was', 'were', 'with',
  'item', 'items', 'thing', 'things', 'stuff', 'lost', 'found', 'missing', 'report',
  'bag', 'bags', 'backpack', 'backpacks', 'wallet', 'wallets', 'phone', 'phones', 'mobile', 'laptop', 'laptops',
  'key', 'keys', 'umbrella', 'umbrellas', 'bottle', 'bottles', 'case', 'cases', 'charger', 'chargers',
  'headphone', 'headphones', 'earbud', 'earbuds', 'document', 'documents', 'clothing', 'clothes', 'accessory', 'accessories',
]);

const LOCATION_GENERIC_TERMS = new Set([
  ...GENERIC_TERMS,
  'building', 'campus', 'college', 'office', 'school', 'station', 'location', 'place', 'area', 'room',
]);

const COLOR_ALIASES = new Map([
  ['grey', 'gray'], ['navy', 'blue'], ['azure', 'blue'], ['teal', 'blue'], ['maroon', 'red'],
  ['violet', 'purple'], ['beige', 'brown'], ['tan', 'brown'],
]);

function normalized(value) {
  let text = String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[-_/]+/g, ' ')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // A deliberately small set of spelling and spacing variants. This is not
  // semantic or image recognition, and it does not infer unreported details.
  text = text
    .replace(/\bback\s+pack\b/g, 'backpack')
    .replace(/\bcell\s+phone\b/g, 'phone')
    .replace(/\bmobile\s+phone\b/g, 'phone')
    .replace(/\bsmart\s*phone\b/g, 'phone')
    .replace(/\bi\s*phone\b/g, 'phone')
    .replace(/\bear\s*buds\b/g, 'earbuds')
    .replace(/\bnote\s+book\b/g, 'notebook')
    .replace(/\bwater\s+bottle\b/g, 'bottle')
    .replace(/\bpatches\b/g, 'patch')
    .replace(/\bstickers\b/g, 'sticker')
    .replace(/\bstraps\b/g, 'strap');
  return text;
}

function normalizedCategory(value) {
  const category = normalized(value);
  return category.endsWith('ies') ? `${category.slice(0, -3)}y` : category.endsWith('s') && category.length > 3 ? category.slice(0, -1) : category;
}

function normalizedColors(value) {
  const terms = normalized(value).split(' ').filter(Boolean).map((term) => COLOR_ALIASES.get(term) || term);
  return new Set(terms);
}

function hasOverlap(a, b) {
  return [...a].some((value) => b.has(value));
}

function itemNamesAlign(aStr, bStr, colorsSet = new Set()) {
  const normA = normalized(aStr);
  const normB = normalized(bStr);
  if (!normA || !normB) return false;
  if (normA === normB) return true;

  const stopWords = new Set(['a', 'an', 'the', 'my', 'with', 'and', 'for', 'of', 'in', 'on']);
  const tokensA = normA.split(' ').filter((t) => t.length > 1 && !colorsSet.has(t) && !stopWords.has(t));
  const tokensB = normB.split(' ').filter((t) => t.length > 1 && !colorsSet.has(t) && !stopWords.has(t));

  if (tokensA.length === 0 || tokensB.length === 0) return false;

  const aInB = tokensA.every((t) => tokensB.includes(t));
  const bInA = tokensB.every((t) => tokensA.includes(t));
  if (aInB || bInA) return true;

  const overlap = tokensA.filter((t) => tokensB.includes(t));
  if (overlap.length > 0) return true;

  return false;
}

function descriptorTerms(report) {
  const colors = normalizedColors(report.color);
  return new Set(
    normalized(`${report.item || ''} ${report.description || ''}`)
      .split(' ')
      .filter((term) => term.length > 2 && !GENERIC_TERMS.has(term) && !colors.has(term)),
  );
}

function locationTerms(value) {
  return new Set(
    normalized(value)
      .split(' ')
      .filter((term) => term.length > 2 && !LOCATION_GENERIC_TERMS.has(term)),
  );
}

function sharedTerms(a, b) {
  const aTerms = descriptorTerms(a);
  const bTerms = descriptorTerms(b);
  return [...aTerms].filter((term) => bTerms.has(term));
}

function dateDistanceInDays(a, b) {
  const aDate = Date.parse(`${String(a || '').slice(0, 10)}T00:00:00Z`);
  const bDate = Date.parse(`${String(b || '').slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(aDate) || Number.isNaN(bDate)) return null;
  return Math.abs(aDate - bDate) / 86_400_000;
}

function plural(value, count) {
  return `${value}${count === 1 ? '' : 's'}`;
}

function evidenceFor(a, b) {
  const categoryA = normalizedCategory(a.category);
  const categoryB = normalizedCategory(b.category);
  const sameCategory = Boolean(categoryA && categoryB && categoryA === categoryB);
  const categoryConflict = Boolean(categoryA && categoryB && !sameCategory);
  const categoryMissing = !categoryA || !categoryB;

  const colorsA = normalizedColors(a.color);
  const colorsB = normalizedColors(b.color);
  const allColors = new Set([...colorsA, ...colorsB]);

  const itemA = normalized(a.item);
  const itemB = normalized(b.item);
  const sameItemName = Boolean(itemA && itemB && itemA === itemB);
  const alignedItemName = sameItemName || itemNamesAlign(a.item, b.item, allColors);
  const details = sharedTerms(a, b);

  // Subtype & brand semantic detection with hard contradiction check
  const subtypeA = detectCanonicalSubtype(a.item, a.category);
  const subtypeB = detectCanonicalSubtype(b.item, b.category);
  const sameSubtype = Boolean(subtypeA && subtypeB && subtypeA === subtypeB);
  const subtypeConflict = Boolean(subtypeA && subtypeB && subtypeA !== subtypeB);

  const brandA = getCanonicalBrand(`${a.item || ''} ${a.description || ''}`);
  const brandB = getCanonicalBrand(`${b.item || ''} ${b.description || ''}`);
  const brandConflict = Boolean(brandA && brandB && brandA !== brandB);
  const brandMatch = Boolean(brandA && brandB && brandA === brandB);

  const distinctiveA = extractDistinctiveFeatures(`${a.item || ''} ${a.description || ''}`);
  const distinctiveB = extractDistinctiveFeatures(`${b.item || ''} ${b.description || ''}`);
  const sharedDistinctive = distinctiveA.filter((f) => distinctiveB.includes(f));

  const sameColor = colorsA.size > 0 && colorsB.size > 0 && hasOverlap(colorsA, colorsB);
  const colorConflict = colorsA.size > 0 && colorsB.size > 0 && !sameColor;
  const colorMissing = colorsA.size === 0 || colorsB.size === 0;

  const locationA = normalized(a.location);
  const locationB = normalized(b.location);
  const sameLocation = Boolean(locationA && locationB && (locationA === locationB || hasOverlap(locationTerms(locationA), locationTerms(locationB))));
  const locationConflict = Boolean(locationA && locationB && !sameLocation);
  const locationMissing = !locationA || !locationB;

  const daysApart = dateDistanceInDays(a.date, b.date);
  const veryNearDates = daysApart !== null && daysApart <= 2;
  const nearbyDates = daysApart !== null && daysApart <= 7;
  const closeDates = daysApart !== null && daysApart <= 14;

  // A different declared category, subtype, brand, or colour is stronger contrary evidence than
  // loosely similar wording. Missing values are neutral, never positive.
  const qualifies = !categoryConflict
    && !subtypeConflict
    && !colorConflict
    && !brandConflict
    && (
      (sameCategory && (alignedItemName || sharedDistinctive.length >= 1 || details.length >= 2 || (details.length >= 1 && sameColor && (sameLocation || closeDates))))
      || (categoryMissing && alignedItemName && (details.length >= 1 || sameColor) && (sameLocation || closeDates))
    );

  let score = 0;
  if (sameCategory) score += 20;
  if (sameItemName) score += 25;
  else if (alignedItemName) score += 20;
  if (details.length >= 3) score += 20;
  else if (details.length === 2) score += 15;
  else if (details.length === 1) score += 8;
  if (brandMatch) score += 15;
  if (sharedDistinctive.length >= 1) score += 15;
  if (sameColor) score += 8;
  if (sameLocation) score += 8;
  if (veryNearDates) score += 7;
  else if (nearbyDates) score += 5;
  else if (closeDates) score += 2;
  if (locationConflict) score -= 3;
  if (daysApart !== null && daysApart > 30) score -= 4;
  score = Math.max(0, Math.min(100, score));

  const reasons = [
    sameCategory ? 'Same item category' : null,
    sameItemName ? 'Item names normalize to the same description' : alignedItemName ? 'Item names align closely' : null,
    details.length >= 2 ? `${details.length} distinctive report details overlap` : details.length === 1 ? 'One distinctive report detail overlaps with corroborating fields' : null,
    sameColor ? 'Colour is consistent' : null,
    sameLocation ? 'Locations overlap' : null,
    closeDates ? `Report dates are within ${Math.round(daysApart)} ${plural('day', Math.round(daysApart))}` : null,
  ].filter(Boolean);

  const cautions = [
    categoryMissing ? 'One report is missing a category.' : null,
    colorMissing ? 'One report is missing a colour.' : null,
    locationMissing ? 'One report is missing a location.' : null,
    daysApart === null ? 'One report has no usable date.' : null,
    locationConflict ? 'Locations differ; reviewers should confirm movement or handover context.' : null,
    daysApart !== null && daysApart > 14 ? 'Report dates are more than two weeks apart.' : null,
  ].filter(Boolean);

  return {
    qualifies,
    // This supports stable ordering only. It is not a probability, confidence,
    // or ownership decision, and the UI renders a lead-strength label instead.
    score,
    strength: score >= 70 ? 'Strong lead' : 'Possible lead',
    reasons,
    cautions,
  };
}

export function similarity(a, b) {
  return evidenceFor(a, b).score;
}

/**
 * Checks an exact lost/found pair with the same conservative criteria used by
 * the matching UI. It deliberately returns no matching evidence or report
 * fields, so callers can validate an action without disclosing found-item
 * details to a customer.
 */
export function isPossibleMatchPair(lostReport, foundReport) {
  if (lostReport?.type !== 'lost' || foundReport?.type !== 'found') return false;
  if (TERMINAL_REPORT_STATUSES.has(lostReport.status) || TERMINAL_REPORT_STATUSES.has(foundReport.status)) return false;
  return evidenceFor(lostReport, foundReport).qualifies;
}

/**
 * Conservative, explainable text-and-metadata candidate matching. It does not
 * inspect report or asset images, create records, or treat a pair as proof of
 * ownership.
 */
export function buildMatches(reports, user, { clean, publicReport }) {
  const ownsReport = (report) => Boolean(user?.id && report?.ownerId && report.ownerId === user.id) || Boolean(user?.databaseId && report?.ownerDatabaseId && report.ownerDatabaseId === user.databaseId);
  const activeReports = reports.filter((report) => !TERMINAL_REPORT_STATUSES.has(report.status));
  const lost = activeReports.filter((report) => report.type === 'lost');
  const found = activeReports.filter((report) => report.type === 'found');
  const matches = [];
  const matchIds = new Set();
  for (const lostReport of lost) {
    for (const foundReport of found) {
      const isParticipant = !user || user.role !== 'user' || ownsReport(lostReport) || ownsReport(foundReport);
      if (!isParticipant) continue;

      const evidence = evidenceFor(lostReport, foundReport);
      if (!evidence.qualifies) continue;
      const id = `${lostReport.id}-${foundReport.id}`;
      if (matchIds.has(id)) continue;
      matchIds.add(id);

      const visibleLost = !user || user.role !== 'user' || ownsReport(lostReport) ? clean(lostReport) : publicReport(lostReport);
      const visibleFound = !user || user.role !== 'user' || ownsReport(foundReport) ? clean(foundReport) : publicReport(foundReport);
      const matchCreatedAt = new Date(Math.max(Date.parse(lostReport.createdAt || lostReport.date || 0) || 0, Date.parse(foundReport.createdAt || foundReport.date || 0) || 0)).toISOString();

      matches.push({
        id,
        createdAt: matchCreatedAt,
        lost: visibleLost,
        found: visibleFound,
        score: evidence.score,
        strength: evidence.strength,
        label: 'Possible Match — Admin Verification Required',
        reasons: evidence.reasons,
        cautions: evidence.cautions,
        limitations: 'Rule-based text and report-metadata comparison only. It does not examine images, assess identity, or estimate ownership probability.',
      });
    }
  }
  const getMatchTime = (m) => Math.max(
    Date.parse(m.createdAt || 0) || 0,
    Date.parse(m.lost?.createdAt || m.lost?.date || 0) || 0,
    Date.parse(m.found?.createdAt || m.found?.date || 0) || 0
  );
  return matches.sort((a, b) => getMatchTime(b) - getMatchTime(a) || b.score - a.score || a.id.localeCompare(b.id));
}

/**
 * Asynchronously enhances candidate matches with deep multimodal vision analysis
 * and semantic image-to-description comparison.
 */
export async function enhanceMatchesWithAI(matches, { getImageBuffer, apiKey } = {}) {
  if (!Array.isArray(matches) || matches.length === 0) return matches;

  const enhanced = await Promise.all(
    matches.map(async (match) => {
      try {
        const visual = await analyzeMatchVisuals({
          lostReport: match.lost,
          foundReport: match.found,
          getImageBuffer,
          apiKey,
        });

        if (!visual) return match;

        // If hard contradiction occurred during analysis (brand conflict, category conflict, etc.)
        if (visual.categoryCompatibility === 'Incompatible' || visual.score === 0) {
          return {
            ...match,
            score: 0,
            attributeSimilarity: 0,
            visualAppearanceSimilarity: 0,
            physicalIdentityConfidence: 0,
            categoryCompatibility: 'Incompatible',
            positiveEvidence: [],
            contradictoryEvidence: visual.contradictoryEvidence || ['Contradictory attributes detected'],
            missingEvidence: visual.missingEvidence || [],
            aiRecommendation: visual.aiRecommendation || 'Match rejected due to contradictory attributes.',
            strength: 'Low Confidence Lead',
            label: match.label || 'Possible Match — Admin Verification Required',
            cautions: [...match.cautions, ...(visual.contradictoryEvidence || [])],
          };
        }

        const combinedReasons = [...match.reasons];
        if (visual.reason && !combinedReasons.includes(visual.reason)) {
          combinedReasons.unshift(visual.reason);
        }
        if (Array.isArray(visual.details)) {
          for (const d of visual.details) {
            if (d && !combinedReasons.includes(d)) {
              combinedReasons.push(d);
            }
          }
        }

        const calibratedScore = typeof visual.score === 'number' ? visual.score : match.score;
        const identityConfidence = typeof visual.physicalIdentityConfidence === 'number' ? visual.physicalIdentityConfidence : 25;
        const appearanceSimilarity = typeof visual.visualAppearanceSimilarity === 'number' ? visual.visualAppearanceSimilarity : null;
        const attrSimilarity = typeof visual.attributeSimilarity === 'number' ? visual.attributeSimilarity : 50;

        let strengthLabel = visual.strength || 'Weak Candidate';
        if (calibratedScore >= 90) {
          strengthLabel = 'Very Strong Candidate Match';
        } else if (calibratedScore >= 75) {
          strengthLabel = 'Strong Candidate Match';
        } else if (calibratedScore >= 55) {
          strengthLabel = 'Possible Match — Requires Review';
        } else {
          strengthLabel = 'Weak Candidate — Do Not Auto-Promote';
        }

        const isVisualVerified = Boolean(visual.hasImageAnalysis && (visual.isExactImageDuplicate || identityConfidence >= 70 || calibratedScore >= 85));

        return {
          ...match,
          score: calibratedScore,
          visualScore: identityConfidence,
          attributeSimilarity: attrSimilarity,
          visualAppearanceSimilarity: appearanceSimilarity,
          physicalIdentityConfidence: identityConfidence,
          categoryCompatibility: visual.categoryCompatibility || 'Compatible',
          locationCompatibility: visual.locationCompatibility ?? 100,
          dateCompatibility: visual.dateCompatibility ?? 100,
          isExactImageDuplicate: Boolean(visual.isExactImageDuplicate),
          imageDuplicateMetric: visual.imageDuplicateMetric ?? null,
          positiveEvidence: visual.positiveEvidence || [],
          contradictoryEvidence: visual.contradictoryEvidence || [],
          missingEvidence: visual.missingEvidence || [],
          aiRecommendation: visual.aiRecommendation || 'Manual review required before verification.',
          hasImageAnalysis: visual.hasImageAnalysis,
          aiVisionVerified: isVisualVerified,
          detectedObject: visual.detectedObject || null,
          detectedBrand: visual.detectedBrand || null,
          visualReason: visual.reason || null,
          visualDetails: Array.isArray(visual.details) ? visual.details : [],
          strength: strengthLabel,
          label: match.label || 'Possible Match — Admin Verification Required',
          aiVisionBadge: isVisualVerified
            ? 'Verified Physical Identity'
            : (visual.hasImageAnalysis ? 'Visual Inspected — Candidate Lead' : null),
          reasons: combinedReasons,
          limitations: visual.hasImageAnalysis
            ? 'Evidence-based multi-stage AI matching. Evaluates distinctive features, wear, and physical identity. Physical handover requires administrator verification.'
            : 'AI-powered semantic text and report-metadata comparison. Administrator verification required before item release.',
        };
      } catch (err) {
        return match;
      }
    })
  );

  const getMatchTime = (m) => Math.max(
    Date.parse(m.createdAt || 0) || 0,
    Date.parse(m.lost?.createdAt || m.lost?.date || 0) || 0,
    Date.parse(m.found?.createdAt || m.found?.date || 0) || 0
  );

  return enhanced
    .filter((m) => m.score > 0)
    .sort((a, b) => getMatchTime(b) - getMatchTime(a) || b.score - a.score || a.id.localeCompare(b.id));
}
