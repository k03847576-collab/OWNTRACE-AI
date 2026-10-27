const COLLECTIONS = Object.freeze(['users', 'organizations', 'assets', 'reports', 'claims', 'notifications', 'audits', 'handover', 'passwordResets', 'oauthExchanges']);

export function isDemoRecord(record = {}) {
  return record.demo === true
    || String(record.id || '').startsWith('demo-')
    || String(record.email || '').endsWith('.local');
}

function recordError(errors, collection, legacyId, code) {
  errors.push({ collection, legacyId: legacyId || null, code });
}

export function validateLegacyStore(source) {
  const errors = [];
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    return { valid: false, errors: [{ collection: null, legacyId: null, code: 'source_not_object' }] };
  }

  const ids = new Map();
  for (const collection of COLLECTIONS) {
    const rows = source[collection] || [];
    if (!Array.isArray(rows)) {
      recordError(errors, collection, null, 'collection_not_array');
      continue;
    }
    const seen = new Set();
    for (const row of rows) {
      const legacyId = String(row?.id || '');
      if (!legacyId) recordError(errors, collection, null, 'missing_legacy_id');
      else if (seen.has(legacyId)) recordError(errors, collection, legacyId, 'duplicate_legacy_id');
      else seen.add(legacyId);
    }
    ids.set(collection, seen);
  }

  const users = ids.get('users') || new Set();
  const reports = ids.get('reports') || new Set();
  const assets = ids.get('assets') || new Set();
  for (const report of source.reports || []) {
    if (report.ownerId && !users.has(String(report.ownerId))) recordError(errors, 'reports', String(report.id || ''), 'missing_owner');
    if (report.assetId && !assets.has(String(report.assetId))) recordError(errors, 'reports', String(report.id || ''), 'missing_asset');
  }
  for (const asset of source.assets || []) {
    if (asset.ownerId && !users.has(String(asset.ownerId))) recordError(errors, 'assets', String(asset.id || ''), 'missing_owner');
  }
  for (const claim of source.claims || []) {
    if (!reports.has(String(claim.lostId || '')) || !reports.has(String(claim.foundId || ''))) recordError(errors, 'claims', String(claim.id || ''), 'missing_report_reference');
    if (claim.userId && !users.has(String(claim.userId))) recordError(errors, 'claims', String(claim.id || ''), 'missing_user');
  }
  for (const handover of source.handover || []) {
    if (!reports.has(String(handover.reportId || ''))) recordError(errors, 'handover', String(handover.id || ''), 'missing_report_reference');
  }
  return { valid: errors.length === 0, errors };
}

function sourceCount(source, collection) {
  return Array.isArray(source[collection]) ? source[collection].length : 0;
}

function includedIds(source, includeDemo) {
  return new Map(COLLECTIONS.map((collection) => [
    collection,
    new Set((source[collection] || [])
      .filter((row) => includeDemo || !isDemoRecord(row))
      .map((row) => String(row.id || ''))
      .filter(Boolean)),
  ]));
}

function validateDemoFiltering(source, includeDemo) {
  if (includeDemo) return [];
  const errors = [];
  const included = includedIds(source, includeDemo);
  const requireIncluded = (collection, row, field, targetCollection) => {
    const value = row[field];
    if (value && !included.get(targetCollection).has(String(value))) {
      recordError(errors, collection, String(row.id || ''), `reference_excluded_by_demo_filter:${field}`);
    }
  };

  for (const row of source.assets || []) requireIncluded('assets', row, 'ownerId', 'users');
  for (const row of source.reports || []) {
    if (isDemoRecord(row)) continue;
    requireIncluded('reports', row, 'ownerId', 'users');
    requireIncluded('reports', row, 'assetId', 'assets');
    requireIncluded('reports', row, 'orgId', 'organizations');
  }
  for (const row of source.claims || []) {
    requireIncluded('claims', row, 'userId', 'users');
    requireIncluded('claims', row, 'lostId', 'reports');
    requireIncluded('claims', row, 'foundId', 'reports');
  }
  for (const row of source.notifications || []) requireIncluded('notifications', row, 'userId', 'users');
  for (const row of source.handover || []) {
    requireIncluded('handover', row, 'reportId', 'reports');
    requireIncluded('handover', row, 'staffId', 'users');
  }
  for (const row of source.passwordResets || []) {
    requireIncluded('passwordResets', row, 'userId', 'users');
    requireIncluded('passwordResets', row, 'createdBy', 'users');
  }
  for (const row of source.oauthExchanges || []) requireIncluded('oauthExchanges', row, 'userId', 'users');
  return errors;
}

/**
 * Produces a non-sensitive import plan. It never returns password hashes,
 * reset-token hashes, OAuth exchange hashes, claim notes, or report text.
 */
export function buildLegacyImportPlan(source, { includeDemo = false, importRunStartedAt = new Date().toISOString() } = {}) {
  const sourceValidation = validateLegacyStore(source);
  const filteringErrors = sourceValidation.valid ? validateDemoFiltering(source, includeDemo) : [];
  const validation = {
    valid: sourceValidation.valid && filteringErrors.length === 0,
    errors: [...sourceValidation.errors, ...filteringErrors],
  };
  const sourceCounts = Object.fromEntries(COLLECTIONS.map((collection) => [collection, sourceCount(source, collection)]));
  const plannedCounts = Object.fromEntries(COLLECTIONS.map((collection) => [collection, 0]));
  const skippedDemoCounts = Object.fromEntries(COLLECTIONS.map((collection) => [collection, 0]));
  const inferredTimestampCounts = Object.fromEntries(COLLECTIONS.map((collection) => [collection, 0]));
  const mappings = [];

  for (const collection of COLLECTIONS) {
    for (const row of source[collection] || []) {
      if (!includeDemo && isDemoRecord(row)) {
        skippedDemoCounts[collection] += 1;
        continue;
      }
      plannedCounts[collection] += 1;
      const inferredTimestamp = !row.createdAt && !row.date && !row.reviewedAt;
      if (inferredTimestamp) inferredTimestampCounts[collection] += 1;
      mappings.push({ collection, legacyId: String(row.id), inferredTimestamp });
    }
  }

  return { dryRun: true, importRunStartedAt, validation, sourceCounts, plannedCounts, skippedDemoCounts, inferredTimestampCounts, mappings };
}

export function reconcileImportPlan(plan, destinationCounts = {}) {
  const reconciliation = {};
  for (const collection of COLLECTIONS) {
    const expected = plan.plannedCounts[collection] || 0;
    const actual = Number(destinationCounts[collection] || 0);
    reconciliation[collection] = { expected, actual, matches: expected === actual };
  }
  return reconciliation;
}

export function assertSafeImportExecution({ execute = false, target = '', environment = '', allowProduction = false } = {}) {
  if (!execute) return;
  if (String(target).toLowerCase() !== 'staging') throw new Error('Import execution is disabled unless target=staging is explicitly selected.');
  if (String(environment).toLowerCase() === 'production' || allowProduction) throw new Error('Production imports are intentionally refused by this utility.');
  throw new Error('Database import execution is not enabled in this release; review the plan and apply it only after separate approval.');
}
