export const OWNERSHIP_REVIEW_STATUSES = Object.freeze([
  'Approved for Collection',
  'Rejected',
  'Disputed',
]);

export function emptyOwnershipVerification() {
  return {
    claimantDescriptionConfirmed: false,
    itemDetailsConfirmed: false,
    lossContextConfirmed: false,
    proofReference: '',
    proofNotRequired: false,
    reviewerNote: '',
  };
}

function cleanText(value, maximum) {
  return typeof value === 'string' ? value.trim().slice(0, maximum) : null;
}

/**
 * This structure is deliberately private. It is persisted with a claim, but
 * never included in claim summaries, customer payloads, or organization
 * overview payloads.
 */
export function normalizeOwnershipVerification(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const proofReference = cleanText(value.proofReference ?? '', 240);
  const reviewerNote = cleanText(value.reviewerNote, 1000);
  if (proofReference === null || reviewerNote === null || reviewerNote.length < 8) return null;
  if (!['claimantDescriptionConfirmed', 'itemDetailsConfirmed', 'lossContextConfirmed', 'proofNotRequired']
    .every((field) => typeof value[field] === 'boolean')) return null;
  return {
    claimantDescriptionConfirmed: value.claimantDescriptionConfirmed,
    itemDetailsConfirmed: value.itemDetailsConfirmed,
    lossContextConfirmed: value.lossContextConfirmed,
    proofReference,
    proofNotRequired: value.proofNotRequired,
    reviewerNote,
  };
}

export function hasSufficientOwnershipVerification(verification) {
  return Boolean(
    verification
    && verification.claimantDescriptionConfirmed
    && verification.itemDetailsConfirmed
    && verification.lossContextConfirmed
    && (verification.proofNotRequired || verification.proofReference.length >= 3)
    && verification.reviewerNote.length >= 8
  );
}
