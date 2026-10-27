import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canStartClaim,
  canTransitionClaim,
  canTransitionReport,
  getAllowedClaimTransitions,
  getAllowedReportTransitions,
  isValidReportStatus,
  REPORT_STATUSES,
} from '../shared/workflow-transitions.js';

const reportEdges = {
  Submitted: ['Under Review', 'Rejected', 'Closed'],
  'Under Review': ['Potential Match', 'Verification Required', 'Rejected', 'Closed'],
  'Potential Match': ['Verification Required', 'Rejected', 'Closed'],
  'Verification Required': ['Approved for Collection', 'Rejected', 'Disputed'],
  'Approved for Collection': ['Recovered', 'Disputed', 'Closed'],
  Recovered: ['Closed'],
  Rejected: ['Closed'],
  Closed: [],
  Disputed: ['Under Review', 'Verification Required', 'Rejected', 'Closed'],
};

test('report workflow accepts only approved non-self transitions', () => {
  for (const current of REPORT_STATUSES) {
    assert.equal(isValidReportStatus(current), true);
    assert.deepEqual(getAllowedReportTransitions(current), reportEdges[current]);
    for (const next of REPORT_STATUSES) {
      assert.equal(canTransitionReport(current, next), reportEdges[current].includes(next), `${current} -> ${next}`);
    }
  }
  assert.equal(isValidReportStatus('not-a-status'), false);
  assert.equal(canTransitionReport('Submitted', 'not-a-status'), false);
});

test('only the approved lost-report states can begin a claim', () => {
  for (const status of REPORT_STATUSES) {
    assert.equal(canStartClaim(status), ['Submitted', 'Under Review', 'Potential Match'].includes(status), status);
  }
});

test('new claim reviews cannot request evidence while legacy evidence claims can finalize', () => {
  assert.deepEqual(getAllowedClaimTransitions('Pending human review'), ['Approved for Collection', 'Rejected', 'Disputed']);
  assert.equal(canTransitionClaim('Pending human review', 'Additional Evidence Requested'), false);
  assert.deepEqual(getAllowedClaimTransitions('Additional Evidence Requested'), ['Approved for Collection', 'Rejected', 'Disputed']);
  for (const terminal of ['Approved for Collection', 'Rejected', 'Disputed']) {
    assert.equal(getAllowedClaimTransitions(terminal).length, 0);
  }
});
