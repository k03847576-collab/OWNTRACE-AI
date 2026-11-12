function targetString(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 160 ? value : null;
}

/**
 * Turns optional, server-owned notification metadata into a client route.
 * Authorization is still enforced by the API that backs every destination.
 */
export function notificationDestination(notification, role) {
  const target = notification?.target;
  if (!target || typeof target !== 'object') return null;

  if (target.type === 'conversation') {
    const reportId = targetString(target.reportId);
    if (!reportId) return null;
    if (role === 'user') return `/messages?report=${encodeURIComponent(reportId)}`;
    if (role === 'admin') return `/admin?section=messages&report=${encodeURIComponent(reportId)}`;
    return null;
  }

  if (target.type === 'match_verification') {
    const verificationId = targetString(target.verificationId);
    if (!verificationId) return null;
    if (role === 'user') return `/messages?verification=${encodeURIComponent(verificationId)}`;
    if (role === 'admin') return `/admin?section=confirmations&verification=${encodeURIComponent(verificationId)}`;
    return null;
  }

  if (target.type === 'match') {
    if (role === 'admin') return '/admin?section=matches';
    return '/matches';
  }

  if (target.type === 'report') {
    const reportId = targetString(target.reportId);
    return reportId ? `/reports?report=${encodeURIComponent(reportId)}` : null;
  }

  return null;
}
