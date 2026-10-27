export { canTransitionClaim } from '../../shared/workflow-transitions.js';

const STAFF_VISIBLE_AUDIT_ACTIONS = new Set([
  'report.created',
  'status.changed',
  'claim.submitted',
  'claim.reviewed',
  'authority.deposit',
]);

export function canAccessReport(user, report) {
  if (!user || !report) return false;
  if (user.role === 'admin') return true;
  if (user.role === 'staff') return report.orgId === user.orgId;
  return report.ownerId === user.id || Boolean(report.demo && report.type === 'found');
}

export function userOwnsAsset(state, user, assetId) {
  if (!assetId) return true;
  return Boolean(state.assets.find((asset) => asset.id === assetId && asset.ownerId === user.id));
}

export function hasActiveDuplicateClaim(state, { userId, lostId, foundId }) {
  return state.claims.some((claim) => (
    claim.userId === userId
    && claim.lostId === lostId
    && claim.foundId === foundId
    && ['Pending human review', 'Additional Evidence Requested'].includes(claim.status)
  ));
}

export function claimSummary(claim) {
  if (!claim) return null;
  return {
    id: claim.id,
    lostId: claim.lostId,
    foundId: claim.foundId,
    status: claim.status,
    createdAt: claim.createdAt,
    reviewedAt: claim.reviewedAt || null,
  };
}

function claimReviewReportSummary(report) {
  if (!report) return null;
  // Claim reviewers already receive the two scoped report summaries. Retain
  // only report-upload paths for those records; asset media and all private
  // ownership evidence stay outside this response.
  const images = Array.isArray(report.images)
    ? report.images.filter((image) => typeof image === 'string' && image.startsWith('/uploads/')).slice(0, 5)
    : [];
  const image = images[0] || (typeof report.image === 'string' && report.image.startsWith('/uploads/') ? report.image : null);
  return {
    id: report.id,
    ref: report.ref,
    item: report.item,
    status: report.status,
    image,
    images,
  };
}

/**
 * The claim-review queue is only returned to staff scoped to the found
 * report's organization and to administrators. It may identify the claimant
 * and the two reports so a reviewer can act on the correct request, but it
 * deliberately excludes all claim evidence and reviewer information.
 */
export function claimReviewSummary(state, claim) {
  const claimant = state.users.find((user) => user.id === claim.userId);
  const lost = state.reports.find((report) => report.id === claim.lostId);
  const found = state.reports.find((report) => report.id === claim.foundId);
  const activity = [
    { status: 'Submitted for review', at: claim.createdAt },
    ...(claim.reviewedAt ? [{ status: claim.status, at: claim.reviewedAt }] : []),
  ];

  return {
    ...claimSummary(claim),
    claimant: claimant ? { id: claimant.id, name: claimant.name } : null,
    lostReport: claimReviewReportSummary(lost),
    foundReport: claimReviewReportSummary(found),
    activity,
  };
}

export function auditSummary(audit, { includeActor = false } = {}) {
  if (!audit) return null;
  return {
    id: audit.id,
    ...(includeActor && audit.actor ? { actor: audit.actor } : {}),
    action: audit.action,
    record: audit.record || null,
    date: audit.date,
    visibility: audit.visibility || 'admin_only',
  };
}

/**
 * Prevent staff from receiving platform-wide audit history. Audit records are
 * linked only through records visible to that organization (or the org itself).
 */
export function organizationOverview(state, user) {
  const isAdmin = user?.role === 'admin';
  const reports = state.reports.filter((report) => isAdmin || report.orgId === user?.orgId);
  if (isAdmin) {
    return {
      reports,
      claims: state.claims.map((claim) => claimReviewSummary(state, claim)),
      audits: state.audits.slice(0, 50).map((audit) => auditSummary(audit, { includeActor: true })),
    };
  }

  const reportIds = new Set(reports.map((report) => report.id));
  const claims = state.claims.filter((claim) => reportIds.has(claim.foundId));
  const claimIds = new Set(claims.map((claim) => claim.id));
  const handoverIds = new Set(state.handover.filter((entry) => reportIds.has(entry.reportId)).map((entry) => entry.id));
  const organizationIds = new Set([user?.orgId]);
  const visibleRecordIds = new Set([...reportIds, ...claimIds, ...handoverIds, ...organizationIds]);
  const audits = state.audits
    .filter((audit) => (
      audit.visibility === 'organization'
      && STAFF_VISIBLE_AUDIT_ACTIONS.has(audit.action)
      && visibleRecordIds.has(audit.record)
    ))
    .slice(0, 50)
    .map((audit) => auditSummary(audit));
  return { reports, claims: claims.map((claim) => claimReviewSummary(state, claim)), audits };
}
