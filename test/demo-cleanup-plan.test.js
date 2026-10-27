import assert from 'node:assert/strict';
import test from 'node:test';
import { buildDemoCleanupPreview } from '../server/services/demo-cleanup-plan.js';

test('demo cleanup preview is read-only and blocks records with linked history', () => {
  const state = {
    reports: [
      { id: 'demo-clear', ref: 'OT-D-1', type: 'lost', item: 'Sample umbrella', demo: true },
      { id: 'demo-linked', ref: 'OT-D-2', type: 'found', item: 'Sample bag', demo: true },
      { id: 'real-report', ref: 'OT-R-1', type: 'lost', item: 'Real item' },
    ],
    claims: [{ id: 'claim-1', lostId: 'real-report', foundId: 'demo-linked' }],
    messages: [],
    matchVerifications: [],
    notifications: [],
    handover: [],
    audits: [{ id: 'audit-1', record: 'demo-linked' }],
  };

  const preview = buildDemoCleanupPreview(state);

  assert.equal(preview.mode, 'preview_only');
  assert.equal(preview.cleanupIsImplemented, false);
  assert.deepEqual(preview.eligibleReports.map((report) => report.id), ['demo-clear']);
  assert.deepEqual(preview.blockedReports[0].report.id, 'demo-linked');
  assert.deepEqual(preview.blockedReports[0].reasons, ['linked ownership claim', 'immutable audit entry']);
  assert.equal(state.reports.length, 3);
  assert.equal(state.claims.length, 1);
});
