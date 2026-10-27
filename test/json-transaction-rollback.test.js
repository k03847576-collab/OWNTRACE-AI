import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createJsonApplicationRepository } from '../server/data/json-application-repository.js';

const admin = { id: 'admin', role: 'admin' };
const staff = { id: 'staff', role: 'staff', orgId: 'org-a' };
const user = { id: 'user', role: 'user' };
const verifiedOwnershipChecklist = {
  claimantDescriptionConfirmed: true,
  itemDetailsConfirmed: true,
  lossContextConfirmed: true,
  proofReference: 'Synthetic proof checked in person',
  proofNotRequired: false,
  reviewerNote: 'Reviewer compared the claimant evidence with the item record.',
};

function fixture({ claims = [], lostStatus = 'Submitted' } = {}) {
  return {
    users: [admin, staff, user],
    organizations: [{ id: 'org-a', name: 'Organization A', type: 'Campus' }],
    assets: [],
    reports: [
      { id: 'lost', ref: 'OT-T-LOST', type: 'lost', item: 'Blue bag', category: 'Bags', status: lostStatus, ownerId: 'user', orgId: null },
      { id: 'found', ref: 'OT-T-FOUND', type: 'found', item: 'Blue bag', category: 'Bags', status: 'Under Review', ownerId: 'staff', orgId: 'org-a' },
    ],
    claims,
    notifications: [],
    audits: [],
    handover: [],
    passwordResets: [],
    oauthExchanges: [],
    messages: [],
    matchVerifications: [],
  };
}

function createFailureControlledFs() {
  let failure = null;
  const fsModule = new Proxy(fs, {
    get(target, property) {
      if (property === 'writeFileSync') return (...args) => {
        if (failure === 'write') throw new Error('simulated write failure');
        return target.writeFileSync(...args);
      };
      if (property === 'renameSync') return (...args) => {
        if (failure === 'rename') throw new Error('simulated rename failure');
        return target.renameSync(...args);
      };
      const value = target[property];
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  return { fsModule, fail(next) { failure = next; } };
}

async function withRepository(seed, work) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'owntrace-json-rollback-test-'));
  const dataFile = path.join(root, 'store.json');
  const controlledFs = createFailureControlledFs();
  const repository = createJsonApplicationRepository({ dataFile, seed, fsModule: controlledFs.fsModule });
  try {
    return await work({ repository, dataFile, controlledFs });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test('failed JSON writes and renames roll back report, notification, and audit changes', async () => {
  for (const failure of ['write', 'rename']) {
    await withRepository(fixture(), async ({ repository, dataFile, controlledFs }) => {
      controlledFs.fail(failure);
      await assert.rejects(
        repository.updateReportStatus(staff, 'found', 'Potential Match'),
        /Could not persist configured JSON data store/,
      );
      controlledFs.fail(null);

      assert.equal((await repository.getReport(staff, 'found')).status, 'Under Review');
      assert.deepEqual(await repository.listNotifications(staff), []);
      const overview = await repository.getAdminOverview(admin);
      assert.equal(overview.audits.some((audit) => audit.action === 'status.changed'), false);
      assert.equal(JSON.parse(fs.readFileSync(dataFile, 'utf8')).reports.find((report) => report.id === 'found').status, 'Under Review');
    });
  }
});

test('failed claim creation and review persistence leave all related JSON records unchanged', async () => {
  await withRepository(fixture(), async ({ repository, controlledFs }) => {
    controlledFs.fail('write');
    await assert.rejects(repository.createClaim(user, { lostId: 'lost', foundId: 'found', note: 'synthetic note' }), /Could not persist/);
    controlledFs.fail(null);
    assert.equal((await repository.getReport(user, 'lost')).status, 'Submitted');
    assert.equal((await repository.getOrganizationOverview(staff)).claims.length, 0);
    assert.equal((await repository.getAdminOverview(admin)).audits.some((audit) => audit.action === 'claim.submitted'), false);
  });

  const pendingClaim = { id: 'claim', lostId: 'lost', foundId: 'found', userId: 'user', note: 'synthetic note', status: 'Pending human review', createdAt: '2026-01-01T00:00:00.000Z' };
  await withRepository(fixture({ claims: [pendingClaim], lostStatus: 'Verification Required' }), async ({ repository, dataFile, controlledFs }) => {
    controlledFs.fail('rename');
    await assert.rejects(repository.reviewClaim(staff, 'claim', { status: 'Approved for Collection', verification: verifiedOwnershipChecklist }), /Could not persist/);
    controlledFs.fail(null);
    assert.equal((await repository.getReport(user, 'lost')).status, 'Verification Required');
    assert.equal((await repository.getOrganizationOverview(staff)).claims[0].status, 'Pending human review');
    assert.deepEqual(await repository.listNotifications(user), []);
    assert.equal((await repository.getAdminOverview(admin)).audits.some((audit) => audit.action === 'claim.reviewed'), false);
    assert.equal('ownershipVerification' in JSON.parse(fs.readFileSync(dataFile, 'utf8')).claims[0], false);
  });
});

test('failed messaging and customer-confirmation writes leave related JSON records unchanged', async () => {
  for (const failure of ['write', 'rename']) {
    await withRepository(fixture(), async ({ repository, controlledFs }) => {
      controlledFs.fail(failure);
      await assert.rejects(repository.sendReportMessage(admin, 'lost', 'synthetic customer update'), /Could not persist/);
      controlledFs.fail(null);
      const conversations = await repository.listCustomerConversations(user);
      assert.equal(conversations.find((conversation) => conversation.report.id === 'lost').messages.length, 0);
      assert.deepEqual(await repository.listNotifications(user), []);
      assert.equal((await repository.getAdminOverview(admin)).audits.some((audit) => audit.action === 'report.message_sent'), false);

      controlledFs.fail(failure);
      await assert.rejects(repository.createMatchVerification(admin, { lostId: 'lost', foundId: 'found' }), /Could not persist/);
      controlledFs.fail(null);
      assert.deepEqual(await repository.listMatchVerifications(user), []);
      assert.deepEqual(await repository.listNotifications(user), []);
      assert.equal((await repository.getAdminOverview(admin)).audits.some((audit) => audit.action === 'match.confirmation_requested'), false);
    });
  }
});

test('private-note reads fail closed when their audit cannot persist', async () => {
  const privateClaim = { id: 'claim', lostId: 'lost', foundId: 'found', userId: 'user', note: 'synthetic private evidence', status: 'Pending human review', createdAt: '2026-01-01T00:00:00.000Z' };
  await withRepository(fixture({ claims: [privateClaim], lostStatus: 'Verification Required' }), async ({ repository, controlledFs }) => {
    controlledFs.fail('write');
    await assert.rejects(repository.getAdminClaimPrivateNote(admin, 'claim'), /Could not persist/);
    controlledFs.fail(null);

    const before = await repository.getAdminOverview(admin);
    assert.equal('note' in before.claims[0], false);
    assert.equal(before.audits.some((audit) => audit.action === 'claim.private_note_viewed'), false);

    const viewed = await repository.getAdminClaimPrivateNote(admin, 'claim');
    assert.equal(viewed.id, 'claim');
    assert.equal((await repository.getAdminOverview(admin)).audits.some((audit) => audit.action === 'claim.private_note_viewed'), true);
  });
});

test('legacy evidence claims can finalize while disputed claims block both linked reports', async () => {
  const legacyClaim = { id: 'legacy', lostId: 'lost', foundId: 'found', userId: 'user', note: 'legacy evidence', status: 'Additional Evidence Requested', createdAt: '2026-01-01T00:00:00.000Z' };
  await withRepository(fixture({ claims: [legacyClaim], lostStatus: 'Verification Required' }), async ({ repository }) => {
    const result = await repository.reviewClaim(staff, 'legacy', { status: 'Approved for Collection', verification: verifiedOwnershipChecklist });
    assert.equal(result.kind, 'updated');
    assert.equal('note' in result.claim, false);
    assert.equal((await repository.getReport(user, 'lost')).status, 'Approved for Collection');
    assert.equal((await repository.listNotifications(user)).length, 1);
  });

  const disputedClaim = { id: 'disputed', lostId: 'lost', foundId: 'found', userId: 'user', note: 'disputed evidence', status: 'Disputed', createdAt: '2026-01-01T00:00:00.000Z' };
  await withRepository(fixture({ claims: [disputedClaim], lostStatus: 'Disputed' }), async ({ repository }) => {
    assert.equal((await repository.updateReportStatus(staff, 'found', 'Potential Match')).kind, 'claim_workflow_active');
    assert.equal((await repository.updateReportStatus(admin, 'lost', 'Under Review')).kind, 'claim_workflow_active');
    assert.equal((await repository.getReport(user, 'lost')).status, 'Disputed');
    assert.equal((await repository.getReport(staff, 'found')).status, 'Under Review');
    assert.deepEqual(await repository.listNotifications(user), []);
    assert.equal((await repository.getAdminOverview(admin)).audits.length, 0);
  });
});
