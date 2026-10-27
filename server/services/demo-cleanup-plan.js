function entries(value) {
  return Array.isArray(value) ? value : [];
}

function reportReference(report) {
  return {
    id: report.id,
    ref: report.ref || null,
    type: report.type || null,
    item: report.item || null,
    createdAt: report.createdAt || null,
  };
}

/**
 * Produces a non-mutating, conservative plan for explicitly marked demo
 * reports. A report is eligible only when removing it could not orphan a
 * linked record or an immutable audit entry. This module intentionally does
 * not contain a delete operation.
 */
export function buildDemoCleanupPreview(state) {
  const reports = entries(state?.reports);
  const claims = entries(state?.claims);
  const messages = entries(state?.messages);
  const verifications = entries(state?.matchVerifications);
  const notifications = entries(state?.notifications);
  const handovers = entries(state?.handover);
  const audits = entries(state?.audits);
  const demoReports = reports.filter((report) => report?.demo === true);

  const blockedReports = demoReports.map((report) => {
    const reasons = [];
    if (claims.some((claim) => claim.lostId === report.id || claim.foundId === report.id)) reasons.push('linked ownership claim');
    if (messages.some((message) => message.reportId === report.id)) reasons.push('linked customer conversation');
    if (verifications.some((verification) => verification.lostId === report.id || verification.foundId === report.id)) reasons.push('linked customer confirmation');
    if (notifications.some((notification) => notification.target?.reportId === report.id)) reasons.push('linked notification');
    if (handovers.some((handover) => handover.reportId === report.id)) reasons.push('linked custody record');
    if (audits.some((audit) => audit.record === report.id)) reasons.push('immutable audit entry');
    if (report.image || (Array.isArray(report.images) && report.images.length > 0)) reasons.push('uploaded report image');
    return { report: reportReference(report), reasons };
  });

  return {
    mode: 'preview_only',
    cleanupIsImplemented: false,
    demoReports: demoReports.map(reportReference),
    eligibleReports: blockedReports.filter((entry) => entry.reasons.length === 0).map((entry) => entry.report),
    blockedReports: blockedReports.filter((entry) => entry.reasons.length > 0),
    nextStep: 'No data was changed. Review this preview and obtain separate written approval before considering a cleanup implementation.',
  };
}
