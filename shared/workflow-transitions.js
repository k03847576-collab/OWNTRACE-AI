export const REPORT_STATUSES = Object.freeze([
  'Submitted',
  'Under Review',
  'Potential Match',
  'Verification Required',
  'Approved for Collection',
  'Recovered',
  'Rejected',
  'Closed',
  'Disputed',
]);

const REPORT_STATUS_SET = new Set(REPORT_STATUSES);

const REPORT_TRANSITIONS = Object.freeze({
  Submitted: new Set(['Under Review', 'Rejected', 'Closed']),
  'Under Review': new Set(['Potential Match', 'Verification Required', 'Rejected', 'Closed']),
  'Potential Match': new Set(['Verification Required', 'Rejected', 'Closed']),
  'Verification Required': new Set(['Approved for Collection', 'Rejected', 'Disputed']),
  'Approved for Collection': new Set(['Recovered', 'Disputed', 'Closed']),
  Recovered: new Set(['Closed']),
  Rejected: new Set(['Closed']),
  Closed: new Set(),
  Disputed: new Set(['Under Review', 'Verification Required', 'Rejected', 'Closed']),
});

const CLAIM_REVIEW_TRANSITIONS = Object.freeze({
  'Pending human review': new Set(['Approved for Collection', 'Rejected', 'Disputed']),
  'Additional Evidence Requested': new Set(['Approved for Collection', 'Rejected', 'Disputed']),
  'Approved for Collection': new Set(),
  Rejected: new Set(),
  Disputed: new Set(),
});

const CLAIMABLE_LOST_REPORT_STATUSES = new Set(['Submitted', 'Under Review', 'Potential Match']);

export function isValidReportStatus(status) {
  return REPORT_STATUS_SET.has(status);
}

export function canTransitionReport(currentStatus, nextStatus) {
  return Boolean(REPORT_TRANSITIONS[currentStatus]?.has(nextStatus));
}

export function getAllowedReportTransitions(status) {
  return [...(REPORT_TRANSITIONS[status] || [])];
}

export function canStartClaim(lostReportStatus) {
  return CLAIMABLE_LOST_REPORT_STATUSES.has(lostReportStatus);
}

export function canTransitionClaim(currentStatus, nextStatus) {
  return Boolean(CLAIM_REVIEW_TRANSITIONS[currentStatus]?.has(nextStatus));
}

export function getAllowedClaimTransitions(status) {
  return [...(CLAIM_REVIEW_TRANSITIONS[status] || [])];
}

export function hasControllingClaimForReport(state, reportId) {
  return state.claims.some((claim) => (
    (claim.lostId === reportId || claim.foundId === reportId)
    && ['Pending human review', 'Additional Evidence Requested', 'Disputed'].includes(claim.status)
  ));
}
