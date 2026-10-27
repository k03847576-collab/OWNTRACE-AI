/**
 * Small persistence contract shared by the local JSON implementation and the
 * prepared PostgreSQL adapter.  Route handlers may work with a loaded state
 * object in JSON mode, but they must never perform file I/O themselves.
 */
export const JSON_COLLECTIONS = Object.freeze([
  'users',
  'organizations',
  'assets',
  'reports',
  'claims',
  'notifications',
  'audits',
  'handover',
  'passwordResets',
  'oauthExchanges',
  'messages',
  'matchVerifications',
]);

/**
 * The asynchronous application contract used by every API route. Keeping this
 * list explicit lets tests catch an incomplete persistence implementation
 * before PostgreSQL mode is ever enabled.
 */
export const APPLICATION_REPOSITORY_METHODS = Object.freeze([
  'healthCheck', 'close',
  'getSessionUser', 'findUserByEmail', 'findUserByGoogleSub', 'createSignup', 'createGoogleUser', 'linkGoogleAccount', 'changePassword', 'consumePasswordReset', 'createOAuthExchange', 'consumeOAuthExchange',
  'listReports', 'getReport', 'createReport', 'updateOwnReport', 'updateReportStatus', 'moderateReport', 'listMatchReports', 'createClaim',
  'listAssets', 'createAsset', 'getAssetImage', 'archiveAsset', 'listNotifications', 'markNotificationRead',
  'listCustomerConversations', 'listAdminConversations', 'listReportMessages', 'sendReportMessage', 'deleteReportMessage', 'getMessageAttachment', 'markReportMessagesRead',
  'listMatchVerifications', 'createMatchVerification', 'respondMatchVerification', 'reviewMatchVerification',
  'getOrganizationOverview', 'getAdminClaimPrivateNote', 'reviewClaim', 'createHandover',
  'issuePasswordReset', 'getAdminOverview', 'updateAdminUser', 'createOrganization', 'updateOrganization',
]);

export function assertApplicationRepository(repository) {
  if (!repository || APPLICATION_REPOSITORY_METHODS.some((method) => typeof repository[method] !== 'function')) {
    throw new TypeError('Repository does not implement the complete application persistence contract.');
  }
  return repository;
}

export function normalizeJsonState(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Repository state must be a JSON object.');
  }

  const state = structuredClone(value);
  for (const collection of JSON_COLLECTIONS) {
    if (!Array.isArray(state[collection])) state[collection] = [];
  }
  return state;
}

export function assertRepository(repository) {
  if (!repository || typeof repository.load !== 'function' || typeof repository.save !== 'function') {
    throw new TypeError('A repository with load() and save() methods is required.');
  }
  return repository;
}
