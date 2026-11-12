import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { createJsonApplicationRepository } from '../server/data/json-application-repository.js';
import { notificationDestination } from '../shared/notification-navigation.js';
import { getAppDateString } from '../shared/item-categories.js';

const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'owntrace-api-test-'));
const fixturePath = path.join(temporaryRoot, 'fixture.json');
const uploadsPath = path.join(temporaryRoot, 'uploads');
const messageUploadsPath = path.join(temporaryRoot, 'private-message-uploads');
const assetUploadsPath = path.join(temporaryRoot, 'private-asset-uploads');
const validLostDate = getAppDateString();
const password = 'TestPass1!';
const hash = await bcrypt.hash(password, 10);
const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6360000002000154a24f9a0000000049454e44ae426082', 'hex');

const fixture = {
  users: [
    { id: 'user-a', name: 'User A', email: 'user-a@example.test', password: hash, role: 'user', orgId: null, tokenVersion: 0 },
    { id: 'user-b', name: 'User B', email: 'user-b@example.test', password: hash, role: 'user', orgId: null, tokenVersion: 0 },
    { id: 'staff-a', name: 'Staff A', email: 'staff-a@example.test', password: hash, role: 'staff', orgId: 'org-a', tokenVersion: 0 },
    { id: 'staff-b', name: 'Staff B', email: 'staff-b@example.test', password: hash, role: 'staff', orgId: 'org-b', tokenVersion: 0 },
    { id: 'admin-a', name: 'Admin A', email: 'admin-a@example.test', password: hash, role: 'admin', orgId: null, tokenVersion: 0 },
  ],
  organizations: [{ id: 'org-a', name: 'Organization A', type: 'Campus' }, { id: 'org-b', name: 'Organization B', type: 'Campus' }],
  assets: [{ id: 'asset-user-b', ownerId: 'user-b', item: 'Private asset', category: 'Other' }],
  reports: [
    { id: 'lost-a', ref: 'OT-T-001', type: 'lost', item: 'Blue bag', category: 'Bags', color: 'Blue', description: 'Blue bag with a plain strap', location: 'A', date: '2026-01-01', status: 'Submitted', ownerId: 'user-a', orgId: null, image: '/uploads/lost-a-photo', images: ['/uploads/lost-a-photo'] },
    { id: 'found-a', ref: 'OT-T-002', type: 'found', item: 'Blue bag', category: 'Bags', color: 'Blue', description: 'Private identifying text must not reach a claimant.', location: 'A', date: '2026-01-01', status: 'Under Review', ownerId: 'staff-a', orgId: 'org-a' },
    { id: 'found-b', ref: 'OT-T-003', type: 'found', item: 'Other bag', category: 'Bags', color: 'Black', description: 'Organization B private text.', location: 'B', date: '2026-01-01', status: 'Under Review', ownerId: 'staff-b', orgId: 'org-b' },
    { id: 'lost-v', ref: 'OT-T-004', type: 'lost', item: 'Green umbrella', category: 'Accessories', color: 'Green', description: 'Green umbrella with a curved handle', location: 'B', date: '2026-01-04', status: 'Submitted', ownerId: 'user-b', orgId: null },
    { id: 'found-v', ref: 'OT-T-005', type: 'found', item: 'Green umbrella', category: 'Accessories', color: 'Green', description: 'Green umbrella with a curved handle at reception.', location: 'B', date: '2026-01-04', status: 'Under Review', ownerId: 'staff-b', orgId: 'org-b' },
  ],
  claims: [],
  notifications: [],
  audits: [
    { id: 'audit-a', actor: 'staff-a', action: 'status.changed', record: 'found-a', date: '2026-01-02T00:00:00.000Z', visibility: 'organization' },
    { id: 'audit-b', actor: 'staff-b', action: 'status.changed', record: 'found-b', date: '2026-01-02T00:00:00.000Z', visibility: 'organization' },
  ],
  handover: [],
  passwordResets: [],
  oauthExchanges: [],
  messages: [],
  matchVerifications: [],
};
fs.writeFileSync(fixturePath, JSON.stringify(fixture));
fs.mkdirSync(uploadsPath, { recursive: true });
fs.writeFileSync(path.join(uploadsPath, 'lost-a-photo'), png);

process.env.OWNTRACE_SKIP_ENV_FILE = 'true';
process.env.DATA_FILE = fixturePath;
process.env.UPLOADS_DIR = uploadsPath;
process.env.MESSAGE_UPLOADS_DIR = messageUploadsPath;
process.env.ASSET_UPLOADS_DIR = assetUploadsPath;
process.env.JWT_SECRET = 'tests-only-signing-secret-not-for-production';
process.env.DEMO_MODE = 'true';
process.env.PERSISTENCE_MODE = 'json';
const { app } = await import('../server/index.js');
const server = app.listen(0);
await new Promise((resolve) => server.once('listening', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

after(async () => {
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  fs.rmSync(temporaryRoot, { recursive: true, force: true });
});

async function request(pathname, { token, method = 'GET', body } = {}) {
  const response = await fetch(`${origin}${pathname}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { response, body: await response.json() };
}

async function formRequest(pathname, { token, body }) {
  const response = await fetch(`${origin}${pathname}`, {
    method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body,
  });
  return { response, body: await response.json() };
}

const signedTokens = new Map();
async function signIn(email) {
  if (signedTokens.has(email)) return signedTokens.get(email);
  const result = await request('/api/auth/signin', { method: 'POST', body: { email, password } });
  assert.equal(result.response.status, 200);
  signedTokens.set(email, result.body.token);
  return result.body.token;
}

let createdClaimId = null;

function verifiedOwnershipChecklist(overrides = {}) {
  return {
    claimantDescriptionConfirmed: true,
    itemDetailsConfirmed: true,
    lossContextConfirmed: true,
    proofReference: 'Synthetic proof checked in person',
    proofNotRequired: false,
    reviewerNote: 'Reviewer compared the claimant evidence with the item record.',
    ...overrides,
  };
}

test('notification target metadata maps only to role-appropriate destinations', () => {
  assert.equal(notificationDestination({ target: { type: 'conversation', reportId: 'lost-a' } }, 'user'), '/messages?report=lost-a');
  assert.equal(notificationDestination({ target: { type: 'conversation', reportId: 'lost-a' } }, 'admin'), '/admin?section=messages&report=lost-a');
  assert.equal(notificationDestination({ target: { type: 'match_verification', verificationId: 'verify-1' } }, 'user'), '/messages?verification=verify-1');
  assert.equal(notificationDestination({ target: { type: 'match_verification', verificationId: 'verify-1' } }, 'admin'), '/admin?section=confirmations&verification=verify-1');
  assert.equal(notificationDestination({ target: { type: 'report', reportId: 'found-a' } }, 'staff'), '/reports?report=found-a');
  assert.equal(notificationDestination({ title: 'Legacy notification' }, 'user'), null);
  assert.equal(notificationDestination({ target: { type: 'conversation', reportId: 'lost-a' } }, 'staff'), null);
});

test('JSON mode starts through the repository and rejects unauthenticated or invalid JWT API requests', { concurrency: false }, async () => {
  const health = await request('/api/health');
  assert.equal(health.response.status, 200);
  assert.equal(health.body.ok, true);
  assert.equal(health.body.mode, 'demo');
  assert.equal((await request('/api/reports')).response.status, 401);
  assert.equal((await request('/api/auth/me', { token: 'not-a-token' })).response.status, 401);
  const missing = await request('/api/no-such-route');
  assert.equal(missing.response.status, 404);
  assert.equal(missing.body.error, 'API route not found.');
});

test('matching redacts found-report details and report creation rejects another user’s asset', { concurrency: false }, async () => {
  const token = await signIn('user-a@example.test');
  const matches = await request('/api/matches', { token });
  assert.equal(matches.response.status, 200);
  assert.equal(matches.body.matches.length, 1);
  assert.equal(matches.body.matches[0].label, 'Possible Match — Admin Verification Required');
  const found = matches.body.matches.find((match) => match.found.id === 'found-a').found;
  assert.equal(found.description, 'Additional identifying details are reserved for ownership verification.');
  assert.equal('ownerId' in found, false);

  const result = await request('/api/reports', {
    token,
    method: 'POST',
    body: { type: 'lost', item: 'Green bag', category: 'Bags', description: 'A valid enough report description.', location: 'Area A', date: validLostDate, assetId: 'asset-user-b' },
  });
  assert.equal(result.response.status, 404);

  const asset = await request('/api/assets', {
    token,
    method: 'POST',
    body: { item: 'Personal bag', category: 'Bags', privateIdentifier: 'synthetic-test-identifier' },
  });
  assert.equal(asset.response.status, 201);
  assert.equal('privateIdentifier' in asset.body.asset, false);
  assert.equal('privateIdentifierHash' in asset.body.asset, false);

  const reports = await request('/api/reports', { token });
  assert.deepEqual(reports.body.reports.map((report) => report.id), ['lost-a']);
});

test('private asset images validate content and remain restricted to their owner after restart', { concurrency: false }, async () => {
  const userAToken = await signIn('user-a@example.test');
  const userBToken = await signIn('user-b@example.test');
  const assetForm = new FormData();
  assetForm.append('item', 'Private camera');
  assetForm.append('category', 'Electronics');
  assetForm.append('image', new Blob([png], { type: 'image/png' }), 'camera.png');
  const created = await formRequest('/api/assets', { token: userAToken, body: assetForm });
  assert.equal(created.response.status, 201);
  assert.equal(created.body.asset.image.contentType, 'image/png');
  assert.equal('storageKey' in created.body.asset.image, false);

  const noAuthentication = await fetch(`${origin}/api/assets/${created.body.asset.id}/image`);
  assert.equal(noAuthentication.status, 401);
  const otherUser = await fetch(`${origin}/api/assets/${created.body.asset.id}/image`, { headers: { Authorization: `Bearer ${userBToken}` } });
  assert.equal(otherUser.status, 404);
  const ownerImage = await fetch(`${origin}/api/assets/${created.body.asset.id}/image`, { headers: { Authorization: `Bearer ${userAToken}` } });
  assert.equal(ownerImage.status, 200);
  assert.match(ownerImage.headers.get('cache-control') || '', /private, no-store/i);
  assert.equal(ownerImage.headers.get('content-type'), 'image/png');

  const reloaded = createJsonApplicationRepository({ dataFile: fixturePath, seed: fixture });
  const afterRestart = await reloaded.listAssets({ id: 'user-a', role: 'user' });
  assert.equal(afterRestart.find((asset) => asset.id === created.body.asset.id).image.contentType, 'image/png');

  const invalidImage = new FormData();
  invalidImage.append('item', 'Invalid image asset');
  invalidImage.append('category', 'Other');
  invalidImage.append('image', new Blob([Buffer.from('not an image')], { type: 'image/png' }), 'not-image.png');
  assert.equal((await formRequest('/api/assets', { token: userAToken, body: invalidImage })).response.status, 400);

  const unsupportedImage = new FormData();
  unsupportedImage.append('item', 'Unsupported image asset');
  unsupportedImage.append('category', 'Other');
  unsupportedImage.append('image', new Blob([Buffer.from('plain text')], { type: 'text/plain' }), 'text.txt');
  assert.equal((await formRequest('/api/assets', { token: userAToken, body: unsupportedImage })).response.status, 400);

  const oversizedImage = new FormData();
  oversizedImage.append('item', 'Oversized image asset');
  oversizedImage.append('category', 'Other');
  oversizedImage.append('image', new Blob([Buffer.alloc(5 * 1024 * 1024 + 1)], { type: 'image/png' }), 'large.png');
  assert.equal((await formRequest('/api/assets', { token: userAToken, body: oversizedImage })).response.status, 413);

  const withoutImage = await request('/api/assets', { token: userAToken, method: 'POST', body: { item: 'No-photo asset', category: 'Other' } });
  assert.equal(withoutImage.response.status, 201);
  assert.equal(withoutImage.body.asset.image, null);
});

test('organization staff cannot see another organization’s reports, audits, or claim workflow', { concurrency: false }, async () => {
  const token = await signIn('staff-a@example.test');
  const overview = await request('/api/organization/overview', { token });
  assert.equal(overview.response.status, 200);
  assert.deepEqual(overview.body.reports.map((report) => report.id), ['found-a']);
  assert.deepEqual(overview.body.audits.map((audit) => audit.id), ['audit-a']);
  const matches = await request('/api/matches', { token });
  assert.equal(matches.response.status, 200);
  assert.deepEqual(matches.body.matches, []);
  const change = await request('/api/reports/found-b/status', { token, method: 'PATCH', body: { status: 'Recovered' } });
  assert.equal(change.response.status, 404);
});

test('administrators and only the report owner can exchange audited, private messages', { concurrency: false }, async () => {
  const adminToken = await signIn('admin-a@example.test');
  const userAToken = await signIn('user-a@example.test');
  const userBToken = await signIn('user-b@example.test');
  const staffToken = await signIn('staff-a@example.test');

  const invalid = await request('/api/reports/lost-a/messages', { token: adminToken, method: 'POST', body: { body: '   ' } });
  assert.equal(invalid.response.status, 400);
  assert.equal((await request('/api/reports/lost-a/messages', { token: userBToken })).response.status, 404);
  assert.equal((await request('/api/reports/lost-a/messages', { token: staffToken })).response.status, 403);
  assert.equal((await request('/api/admin/messages', { token: userAToken })).response.status, 403);
  assert.equal((await request('/api/admin/messages', { token: staffToken })).response.status, 403);

  const sent = await request('/api/reports/lost-a/messages', { token: adminToken, method: 'POST', body: { body: 'Please check your report updates.' } });
  assert.equal(sent.response.status, 201);
  assert.match(sent.response.headers.get('cache-control') || '', /no-store/i);
  const adminListAfterSend = await request('/api/admin/messages', { token: adminToken });
  assert.equal(adminListAfterSend.response.status, 200);
  const adminConversationAfterSend = adminListAfterSend.body.conversations.find((entry) => entry.report.id === 'lost-a');
  assert.ok(adminConversationAfterSend);
  assert.equal(adminConversationAfterSend.report.conversationId, 'lost-a');
  assert.equal(adminConversationAfterSend.report.owner.name, 'User A');
  assert.equal(adminConversationAfterSend.latestMessage.senderRole, 'admin');
  assert.equal(adminConversationAfterSend.latestMessage.body, 'Please check your report updates.');
  const beforeDuplicate = await request('/api/admin/overview', { token: adminToken });
  const duplicate = await request('/api/reports/lost-a/messages', { token: adminToken, method: 'POST', body: { body: 'Please check your report updates.' } });
  assert.equal(duplicate.response.status, 409);
  const afterDuplicate = await request('/api/admin/overview', { token: adminToken });
  assert.equal(afterDuplicate.body.audits.length, beforeDuplicate.body.audits.length);

  const ownConversations = await request('/api/messages', { token: userAToken });
  assert.equal(ownConversations.response.status, 200);
  const ownConversation = ownConversations.body.conversations.find((entry) => entry.report.id === 'lost-a');
  assert.ok(ownConversation);
  assert.equal(ownConversation.report.conversationId, 'lost-a');
  assert.equal(ownConversation.messages[0].senderRole, 'admin');
  assert.equal(ownConversation.latestMessage.body, 'Please check your report updates.');
  assert.equal(ownConversation.lastActivityAt, ownConversation.latestMessage.createdAt);
  assert.deepEqual(ownConversation.report.images, ['/uploads/lost-a-photo']);
  assert.equal((await fetch(`${origin}${ownConversation.report.images[0]}`)).status, 200);
  assert.equal('ownerId' in ownConversation.report, false);
  assert.equal('privateIdentifierHash' in ownConversation.messages[0], false);
  const customerNotifications = (await request('/api/notifications', { token: userAToken })).body.notifications;
  const messageNotification = customerNotifications.find((notification) => notification.title === 'Message about your report');
  assert.deepEqual(messageNotification.target, { type: 'conversation', reportId: 'lost-a' });

  const reply = await request('/api/reports/lost-a/messages', { token: userAToken, method: 'POST', body: { body: 'Thank you. I can provide details to a reviewer.' } });
  assert.equal(reply.response.status, 201);
  const adminConversation = await request('/api/reports/lost-a/messages', { token: adminToken });
  assert.equal(adminConversation.response.status, 200);
  assert.equal(adminConversation.body.report.owner.name, 'User A');
  assert.deepEqual(adminConversation.body.messages.slice(-2).map((message) => message.senderRole), ['admin', 'user']);
  assert.equal(adminConversation.body.messages.at(-1).senderRole, 'user');
  assert.equal('senderId' in adminConversation.body.messages.at(-1), false);
  const adminListAfterReply = await request('/api/admin/messages', { token: adminToken });
  const adminConversationAfterReply = adminListAfterReply.body.conversations.find((entry) => entry.report.id === 'lost-a');
  assert.equal(adminConversationAfterReply.latestMessage.senderRole, 'user');
  assert.equal(adminConversationAfterReply.unreadCount, 1);
  assert.equal((await request('/api/reports/lost-a/messages/read', { token: adminToken, method: 'POST' })).response.status, 200);
  const adminListAfterRead = await request('/api/admin/messages', { token: adminToken });
  assert.equal(adminListAfterRead.body.conversations.find((entry) => entry.report.id === 'lost-a').unreadCount, 0);
  const reloadedRepository = createJsonApplicationRepository({ dataFile: fixturePath, seed: fixture });
  const customerAfterRestart = await reloadedRepository.listCustomerConversations({ id: 'user-a', role: 'user' });
  assert.deepEqual(customerAfterRestart.find((entry) => entry.report.id === 'lost-a').messages.slice(-2).map((message) => message.senderRole), ['admin', 'user']);
  const adminNotifications = (await request('/api/notifications', { token: adminToken })).body.notifications;
  assert.deepEqual(adminNotifications.find((notification) => notification.title === 'Customer reply received').target, { type: 'conversation', reportId: 'lost-a' });
  const staffOverview = await request('/api/organization/overview', { token: staffToken });
  assert.equal(staffOverview.body.audits.some((audit) => /^report\.message_/.test(audit.action)), false);
});

test('conversations stay report-owner scoped and a sender can only soft-unsend their own message', { concurrency: false }, async () => {
  const adminToken = await signIn('admin-a@example.test');
  const userAToken = await signIn('user-a@example.test');
  const userBToken = await signIn('user-b@example.test');

  const toUserA = await request('/api/reports/lost-a/messages', { token: adminToken, method: 'POST', body: { body: 'Scoped message for User A.' } });
  const toUserB = await request('/api/reports/lost-v/messages', { token: adminToken, method: 'POST', body: { body: 'Scoped message for User B.' } });
  assert.equal(toUserA.response.status, 201);
  assert.equal(toUserB.response.status, 201);

  const userAConversations = await request('/api/messages', { token: userAToken });
  const userBConversations = await request('/api/messages', { token: userBToken });
  const userAThread = userAConversations.body.conversations.find((entry) => entry.report.id === 'lost-a');
  const userBThread = userBConversations.body.conversations.find((entry) => entry.report.id === 'lost-v');
  assert.ok(userAThread.messages.some((message) => message.id === toUserA.body.message.id));
  assert.equal(userAThread.messages.some((message) => message.id === toUserB.body.message.id), false);
  assert.ok(userBThread.messages.some((message) => message.id === toUserB.body.message.id));
  assert.equal(userBThread.messages.some((message) => message.id === toUserA.body.message.id), false);

  const forbiddenDelete = await request(`/api/messages/${toUserA.body.message.id}`, { token: userAToken, method: 'DELETE' });
  assert.equal(forbiddenDelete.response.status, 404);
  const deleted = await request(`/api/messages/${toUserA.body.message.id}`, { token: adminToken, method: 'DELETE' });
  assert.equal(deleted.response.status, 200);
  assert.equal(deleted.body.message.deleted, true);
  assert.equal(deleted.body.message.body, '');
  assert.equal(deleted.body.message.attachment, null);
  assert.match(deleted.response.headers.get('cache-control') || '', /no-store/i);
  assert.equal((await request(`/api/messages/${toUserA.body.message.id}`, { token: adminToken, method: 'DELETE' })).response.status, 409);

  const afterDeletion = await request('/api/reports/lost-a/messages', { token: adminToken });
  const hiddenMessage = afterDeletion.body.messages.find((message) => message.id === toUserA.body.message.id);
  assert.deepEqual({ deleted: hiddenMessage.deleted, body: hiddenMessage.body, attachment: hiddenMessage.attachment }, { deleted: true, body: '', attachment: null });
  const persisted = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
  assert.equal(persisted.messages.find((message) => message.id === toUserA.body.message.id).deletedBy, 'admin-a');
  assert.equal(persisted.audits.some((audit) => audit.action === 'report.message_deleted' && audit.record === 'lost-a'), true);
  const reloaded = createJsonApplicationRepository({ dataFile: fixturePath, seed: fixture });
  const afterRestart = await reloaded.listReportMessages({ id: 'user-a', role: 'user' }, 'lost-a');
  assert.equal(afterRestart.messages.find((message) => message.id === toUserA.body.message.id).deleted, true);
});

test('private chat image attachments are validated, owner-scoped, and persist in JSON storage', { concurrency: false }, async () => {
  const adminToken = await signIn('admin-a@example.test');
  const userAToken = await signIn('user-a@example.test');
  const userBToken = await signIn('user-b@example.test');
  const before = await request('/api/reports/lost-a/messages', { token: adminToken });

  const attachmentForm = new FormData();
  attachmentForm.append('body', 'Please compare this reference photo with your item.');
  attachmentForm.append('attachment', new Blob([png], { type: 'image/png' }), 'reference.png');
  const created = await formRequest('/api/reports/lost-a/messages', { token: adminToken, body: attachmentForm });
  assert.equal(created.response.status, 201);
  assert.equal(created.body.message.body, 'Please compare this reference photo with your item.');
  assert.equal(created.body.message.attachment.contentType, 'image/png');
  assert.equal('storageKey' in created.body.message.attachment, false);

  const imageOnlyForm = new FormData();
  imageOnlyForm.append('body', '');
  imageOnlyForm.append('attachment', new Blob([png], { type: 'image/png' }), 'evidence.png');
  const imageOnly = await formRequest('/api/reports/lost-a/messages', { token: userAToken, body: imageOnlyForm });
  assert.equal(imageOnly.response.status, 201);
  assert.equal(imageOnly.body.message.body, '');
  assert.ok(imageOnly.body.message.attachment);

  const attachmentPath = `/api/messages/${created.body.message.id}/attachment`;
  assert.equal((await fetch(`${origin}${attachmentPath}`)).status, 401);
  assert.equal((await request(attachmentPath, { token: userBToken })).response.status, 404);
  const authorized = await fetch(`${origin}${attachmentPath}`, { headers: { Authorization: `Bearer ${userAToken}` } });
  assert.equal(authorized.status, 200);
  assert.match(authorized.headers.get('cache-control') || '', /no-store/i);
  assert.match(authorized.headers.get('content-type') || '', /image\/png/i);
  assert.deepEqual(Buffer.from(await authorized.arrayBuffer()), png);

  const invalidForm = new FormData();
  invalidForm.append('body', '');
  invalidForm.append('attachment', new Blob([Buffer.from('not an image')], { type: 'image/png' }), 'fake.png');
  const invalid = await formRequest('/api/reports/lost-a/messages', { token: userAToken, body: invalidForm });
  assert.equal(invalid.response.status, 400);
  const unsupportedForm = new FormData();
  unsupportedForm.append('attachment', new Blob([Buffer.from('plain text')], { type: 'text/plain' }), 'not-image.txt');
  const unsupported = await formRequest('/api/reports/lost-a/messages', { token: userAToken, body: unsupportedForm });
  assert.equal(unsupported.response.status, 400);
  const oversizedForm = new FormData();
  oversizedForm.append('attachment', new Blob([Buffer.alloc(5 * 1024 * 1024 + 1)], { type: 'image/png' }), 'too-large.png');
  const oversized = await formRequest('/api/reports/lost-a/messages', { token: userAToken, body: oversizedForm });
  assert.equal(oversized.response.status, 413);

  const after = await request('/api/reports/lost-a/messages', { token: adminToken });
  assert.equal(after.body.messages.length, before.body.messages.length + 2);
  const persisted = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
  const stored = persisted.messages.find((message) => message.id === created.body.message.id);
  assert.ok(stored.attachment.storageKey);
  assert.equal(fs.existsSync(path.join(messageUploadsPath, stored.attachment.storageKey)), true);
  assert.equal(persisted.reports.find((report) => report.id === 'lost-a').status, 'Submitted');
  assert.equal(persisted.claims.length, 0);
  const reloaded = createJsonApplicationRepository({ dataFile: fixturePath, seed: fixture });
  const afterRestart = await reloaded.listReportMessages({ id: 'user-a', role: 'user' }, 'lost-a');
  assert.equal(afterRestart.kind, 'ok');
  assert.equal(afterRestart.messages.find((message) => message.id === created.body.message.id).attachment.id, created.body.message.attachment.id);
});

test('customer match confirmations are owner-scoped and never approve a claim or collection', { concurrency: false }, async () => {
  const adminToken = await signIn('admin-a@example.test');
  const userAToken = await signIn('user-a@example.test');
  const userBToken = await signIn('user-b@example.test');
  const before = await request('/api/admin/overview', { token: adminToken });

  const created = await request('/api/admin/match-verifications', { token: adminToken, method: 'POST', body: { lostId: 'lost-v', foundId: 'found-v' } });
  assert.equal(created.response.status, 201);
  const verificationId = created.body.verification.id;
  assert.equal(created.body.verification.status, 'Pending customer confirmation');
  const secondCustomer = await request('/api/admin/match-verifications', { token: adminToken, method: 'POST', body: { lostId: 'lost-a', foundId: 'found-a' } });
  assert.equal(secondCustomer.response.status, 201);
  const adminRequests = await request('/api/match-verifications', { token: adminToken });
  const forUserB = adminRequests.body.verifications.find((entry) => entry.id === verificationId);
  const forUserA = adminRequests.body.verifications.find((entry) => entry.id === secondCustomer.body.verification.id);
  assert.deepEqual(forUserB.owner, { id: 'user-b', name: 'User B' });
  assert.equal(forUserB.lost.id, 'lost-v');
  assert.equal(forUserB.lost.item, 'Green umbrella');
  assert.equal(forUserB.found.id, 'found-v');
  assert.equal(forUserB.claim, null);
  assert.deepEqual(forUserA.owner, { id: 'user-a', name: 'User A' });
  assert.equal(forUserA.lost.id, 'lost-a');
  assert.equal(forUserA.found.id, 'found-a');
  assert.equal((await request('/api/match-verifications', { token: (await signIn('staff-a@example.test')) })).response.status, 403);
  assert.equal((await request(`/api/match-verifications/${verificationId}/respond`, { token: userAToken, method: 'POST', body: { response: 'yes' } })).response.status, 404);

  const userBRequests = await request('/api/match-verifications', { token: userBToken });
  assert.equal(userBRequests.response.status, 200);
  const userBRequest = userBRequests.body.verifications.find((entry) => entry.id === verificationId);
  assert.ok(userBRequest);
  assert.equal('description' in userBRequest.found, false);
  assert.equal('ownerId' in userBRequest, false);
  const verificationNotification = (await request('/api/notifications', { token: userBToken })).body.notifications.find((notification) => notification.title === 'Please review a possible match');
  assert.deepEqual(verificationNotification.target, { type: 'match_verification', verificationId, reportId: 'lost-v' });

  const response = await request(`/api/match-verifications/${verificationId}/respond`, { token: userBToken, method: 'POST', body: { response: 'yes' } });
  assert.equal(response.response.status, 200);
  assert.equal(response.body.verification.status, 'Confirmed by customer');
  assert.equal((await request(`/api/match-verifications/${verificationId}/respond`, { token: userBToken, method: 'POST', body: { response: 'no' } })).response.status, 409);
  const verificationReload = createJsonApplicationRepository({ dataFile: fixturePath, seed: fixture });
  const persistedVerification = (await verificationReload.listMatchVerifications({ id: 'user-b', role: 'user' })).find((entry) => entry.id === verificationId);
  assert.equal(persistedVerification.status, 'Confirmed by customer');
  assert.equal(persistedVerification.response, 'yes');
  const afterResponse = await request('/api/admin/overview', { token: adminToken });
  assert.equal(afterResponse.body.reports.find((report) => report.id === 'lost-v').status, 'Submitted');
  assert.equal(afterResponse.body.reports.find((report) => report.id === 'found-v').status, 'Under Review');
  assert.equal(afterResponse.body.claims.length, before.body.claims.length);
  assert.equal(afterResponse.body.audits.some((audit) => audit.action === 'match.confirmation_responded'), true);
  const adminResponseNotification = (await request('/api/notifications', { token: adminToken })).body.notifications.find((notification) => notification.title === 'Customer match response received');
  assert.deepEqual(adminResponseNotification.target, { type: 'match_verification', verificationId, reportId: 'lost-v' });

  const reviewed = await request(`/api/admin/match-verifications/${verificationId}/review`, { token: adminToken, method: 'POST' });
  assert.equal(reviewed.response.status, 200);
  assert.equal(reviewed.body.verification.status, 'Admin reviewed');
  const reRequest = await request('/api/admin/match-verifications', { token: adminToken, method: 'POST', body: { lostId: 'lost-v', foundId: 'found-v' } });
  assert.equal(reRequest.response.status, 409);
  const intentionalReRequest = await request('/api/admin/match-verifications', { token: adminToken, method: 'POST', body: { lostId: 'lost-v', foundId: 'found-v', reRequest: true } });
  assert.equal(intentionalReRequest.response.status, 201);
});

test('a report owner can upload supported images and edit an eligible report without crossing account boundaries', { concurrency: false }, async () => {
  const userAToken = await signIn('user-a@example.test');
  const userBToken = await signIn('user-b@example.test');
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6360000002000154a24f9a0000000049454e44ae426082', 'hex');
  const form = new FormData();
  const fields = {
    type: 'lost', item: 'Travel umbrella', category: 'Accessories', color: 'Black',
    description: 'Compact black umbrella with a curved handle.', location: 'North gate',
    date: validLostDate, custody: 'Owner report',
  };
  for (const [name, value] of Object.entries(fields)) form.append(name, value);
  form.append('images', new Blob([png], { type: 'image/png' }), 'umbrella-one.png');
  form.append('images', new Blob([png], { type: 'image/png' }), 'umbrella-two.png');

  const created = await formRequest('/api/reports', { token: userAToken, body: form });
  assert.equal(created.response.status, 201);
  assert.equal(created.body.report.images.length, 2);
  assert.equal(created.body.report.image, created.body.report.images[0]);
  assert.equal((await fetch(`${origin}${created.body.report.images[0]}`)).status, 200);

  const foreignEdit = await request(`/api/reports/${created.body.report.id}`, {
    token: userBToken, method: 'PATCH', body: fields,
  });
  assert.equal(foreignEdit.response.status, 404);

  const updated = await request(`/api/reports/${created.body.report.id}`, {
    token: userAToken,
    method: 'PATCH',
    body: { ...fields, color: 'Navy', description: 'Compact navy umbrella with a curved handle.', location: 'South gate' },
  });
  assert.equal(updated.response.status, 200);
  assert.equal(updated.body.report.color, 'Navy');
  assert.equal(updated.body.report.location, 'South gate');
  assert.equal('ownerId' in updated.body.report, false);
});

test('admin moderation and asset archiving preserve records, notify owners, and do not expose private reasons', { concurrency: false }, async () => {
  const adminToken = await signIn('admin-a@example.test');
  const staffToken = await signIn('staff-a@example.test');
  const ownerToken = await signIn('user-b@example.test');
  const userAToken = await signIn('user-a@example.test');

  assert.equal((await request('/api/admin/reports/lost-v/moderation', { token: staffToken, method: 'PATCH', body: { action: 'flag', reason: 'The report details need a second review.' } })).response.status, 403);
  assert.equal((await request('/api/admin/reports/lost-v/moderation', { token: adminToken, method: 'PATCH', body: { action: 'flag', reason: 'short' } })).response.status, 400);

  const flagged = await request('/api/admin/reports/lost-v/moderation', { token: adminToken, method: 'PATCH', body: { action: 'flag', reason: 'The report details need a second review.' } });
  assert.equal(flagged.response.status, 200);
  assert.equal(flagged.body.report.status, 'Submitted');
  assert.equal(flagged.body.report.moderation.state, 'suspicious');

  const ownerReport = await request('/api/reports/lost-v', { token: ownerToken });
  assert.equal(ownerReport.response.status, 200);
  assert.equal('moderation' in ownerReport.body.report, false);
  const ownerNotifications = await request('/api/notifications', { token: ownerToken });
  assert.equal(ownerNotifications.body.notifications.some((notification) => notification.title === 'Your report needs clarification'), true);
  assert.equal((await request('/api/matches', { token: ownerToken })).body.matches.some((match) => match.id === 'lost-v-found-v'), false);

  const flaggedOverview = await request('/api/admin/overview', { token: adminToken });
  const flaggedReport = flaggedOverview.body.reports.find((report) => report.id === 'lost-v');
  assert.equal(flaggedReport.moderation.state, 'suspicious');
  assert.equal(flaggedReport.moderation.reason, 'The report details need a second review.');
  const flagAudit = flaggedOverview.body.audits.find((audit) => audit.action === 'report.suspicious_flagged' && audit.record === 'lost-v');
  assert.ok(flagAudit);
  assert.equal('reason' in flagAudit, false);

  const cleared = await request('/api/admin/reports/lost-v/moderation', { token: adminToken, method: 'PATCH', body: { action: 'clear', reason: 'The submitted details were confirmed by an administrator.' } });
  assert.equal(cleared.response.status, 200);
  assert.equal(cleared.body.report.moderation, null);

  const asset = await request('/api/assets', { token: userAToken, method: 'POST', body: { item: 'Archive test bag', category: 'Bags', description: 'Synthetic archive test asset' } });
  assert.equal(asset.response.status, 201);
  const reportFields = { type: 'lost', item: 'Archive test bag', category: 'Bags', color: 'Blue', description: 'Synthetic report linked to an item profile.', location: 'Test location', date: validLostDate, custody: 'Owner report', assetId: asset.body.asset.id };
  const linkedReport = await request('/api/reports', { token: userAToken, method: 'POST', body: reportFields });
  assert.equal(linkedReport.response.status, 201);

  assert.equal((await request(`/api/admin/assets/${asset.body.asset.id}/archive`, { token: staffToken, method: 'POST', body: { reason: 'The asset requires a separate review.' } })).response.status, 403);
  assert.equal((await request(`/api/admin/assets/${asset.body.asset.id}/archive`, { token: adminToken, method: 'POST', body: { reason: 'short' } })).response.status, 400);
  const archived = await request(`/api/admin/assets/${asset.body.asset.id}/archive`, { token: adminToken, method: 'POST', body: { reason: 'The asset requires a separate review.' } });
  assert.equal(archived.response.status, 200);
  assert.equal(archived.body.asset.archived, true);
  assert.equal(archived.body.asset.linkedReports.some((report) => report.id === linkedReport.body.report.id), true);

  const ownerAssets = await request('/api/assets', { token: userAToken });
  assert.equal(ownerAssets.body.assets.some((entry) => entry.id === asset.body.asset.id), false);
  assert.equal((await request(`/api/reports/${linkedReport.body.report.id}`, { token: userAToken })).response.status, 200);
  const beforeRejectedLink = await request('/api/admin/overview', { token: adminToken });
  const rejectedLink = await request('/api/reports', { token: userAToken, method: 'POST', body: reportFields });
  assert.equal(rejectedLink.response.status, 404);
  const afterRejectedLink = await request('/api/admin/overview', { token: adminToken });
  assert.equal(afterRejectedLink.body.reports.length, beforeRejectedLink.body.reports.length);
  const archiveAudit = afterRejectedLink.body.audits.find((audit) => audit.action === 'asset.archived' && audit.record === asset.body.asset.id);
  assert.ok(archiveAudit);
  assert.equal('reason' in archiveAudit, false);
});

test('report status updates enforce the workflow graph without partial side effects', { concurrency: false }, async () => {
  const staffToken = await signIn('staff-a@example.test');
  const allowed = await request('/api/reports/found-a/status', { token: staffToken, method: 'PATCH', body: { status: 'Potential Match' } });
  assert.equal(allowed.response.status, 200);
  assert.equal(allowed.body.report.status, 'Potential Match');

  const denied = await request('/api/reports/found-a/status', { token: staffToken, method: 'PATCH', body: { status: 'Potential Match' } });
  assert.equal(denied.response.status, 409);
  const invalid = await request('/api/reports/found-a/status', { token: staffToken, method: 'PATCH', body: { status: 'Unknown state' } });
  assert.equal(invalid.response.status, 400);

  const notifications = await request('/api/notifications', { token: staffToken });
  assert.equal(notifications.body.notifications.length, 1);
  assert.equal(notifications.body.notifications[0].title, 'Potential Match Found!');
  assert.match(notifications.body.notifications[0].body, /potential match for your reported item/i);
  assert.deepEqual(notifications.body.notifications[0].target, { type: 'report', reportId: 'found-a' });
  const overview = await request('/api/organization/overview', { token: staffToken });
  assert.equal(overview.body.reports.find((report) => report.id === 'found-a').status, 'Potential Match');
  assert.equal(overview.body.audits.filter((audit) => audit.action === 'status.changed').length, 2);
});

test('claims are de-duplicated and terminal review states cannot be overwritten', { concurrency: false }, async () => {
  const userToken = await signIn('user-a@example.test');
  const first = await request('/api/matches/lost-a-found-a/claim', { token: userToken, method: 'POST', body: { note: 'Proof is available.' } });
  assert.equal(first.response.status, 201);
  createdClaimId = first.body.claim.id;
  const linkedConfirmation = (await request('/api/match-verifications', { token: await signIn('admin-a@example.test') })).body.verifications.find((verification) => verification.lost.id === 'lost-a' && verification.found.id === 'found-a');
  assert.equal(linkedConfirmation.claim.id, createdClaimId);
  const duplicate = await request('/api/matches/lost-a-found-a/claim', { token: userToken, method: 'POST', body: { note: 'Second request.' } });
  assert.equal(duplicate.response.status, 409);

  const staffToken = await signIn('staff-a@example.test');
  const blockedReportChange = await request('/api/reports/found-a/status', { token: staffToken, method: 'PATCH', body: { status: 'Verification Required' } });
  assert.equal(blockedReportChange.response.status, 409);
  const unauthorized = await request(`/api/claims/${first.body.claim.id}`, { token: userToken, method: 'PATCH', body: { status: 'Approved for Collection', verification: verifiedOwnershipChecklist() } });
  assert.equal(unauthorized.response.status, 403);
  const otherOrganizationStaff = await request(`/api/claims/${first.body.claim.id}`, { token: await signIn('staff-b@example.test'), method: 'PATCH', body: { status: 'Approved for Collection', verification: verifiedOwnershipChecklist() } });
  assert.equal(otherOrganizationStaff.response.status, 404);
  const reviewerOverview = await request('/api/organization/overview', { token: staffToken });
  const reviewQueueClaim = reviewerOverview.body.claims.find((claim) => claim.id === first.body.claim.id);
  assert.deepEqual(reviewQueueClaim.claimant, { id: 'user-a', name: 'User A' });
  assert.deepEqual(reviewQueueClaim.lostReport, { id: 'lost-a', ref: 'OT-T-001', item: 'Blue bag', status: 'Verification Required', image: '/uploads/lost-a-photo', images: ['/uploads/lost-a-photo'] });
  assert.deepEqual(reviewQueueClaim.foundReport, { id: 'found-a', ref: 'OT-T-002', item: 'Blue bag', status: 'Potential Match', image: null, images: [] });
  assert.equal(reviewQueueClaim.activity[0].status, 'Submitted for review');
  assert.equal('note' in reviewQueueClaim, false);
  assert.equal('ownershipVerification' in reviewQueueClaim, false);
  const beforeInvalidReview = await request('/api/admin/overview', { token: await signIn('admin-a@example.test') });
  const missingChecklist = await request(`/api/claims/${first.body.claim.id}`, { token: staffToken, method: 'PATCH', body: { status: 'Approved for Collection' } });
  assert.equal(missingChecklist.response.status, 400);
  const incompleteChecklist = await request(`/api/claims/${first.body.claim.id}`, { token: staffToken, method: 'PATCH', body: { status: 'Approved for Collection', verification: verifiedOwnershipChecklist({ lossContextConfirmed: false }) } });
  assert.equal(incompleteChecklist.response.status, 400);
  const afterInvalidReview = await request('/api/admin/overview', { token: await signIn('admin-a@example.test') });
  assert.equal(afterInvalidReview.body.claims.find((claim) => claim.id === first.body.claim.id).status, 'Pending human review');
  assert.equal(afterInvalidReview.body.audits.length, beforeInvalidReview.body.audits.length);
  const approved = await request(`/api/claims/${first.body.claim.id}`, { token: staffToken, method: 'PATCH', body: { status: 'Approved for Collection', verification: verifiedOwnershipChecklist() } });
  assert.equal(approved.response.status, 200);
  assert.equal('note' in approved.body.claim, false);
  assert.equal('ownershipVerification' in approved.body.claim, false);
  const claimantNotifications = await request('/api/notifications', { token: userToken });
  assert.equal(claimantNotifications.body.notifications.some((notification) => notification.title === 'Your claim has been approved for collection'), true);
  const overwritten = await request(`/api/claims/${first.body.claim.id}`, { token: staffToken, method: 'PATCH', body: { status: 'Rejected', verification: verifiedOwnershipChecklist({ claimantDescriptionConfirmed: false, itemDetailsConfirmed: false, lossContextConfirmed: false, proofReference: '' }) } });
  assert.equal(overwritten.response.status, 409);
  assert.equal((await request('/api/notifications', { token: userToken })).body.notifications.some((notification) => notification.title === 'Your claim has been approved for collection'), true);

  for (const status of ['Verification Required', 'Approved for Collection', 'Recovered']) {
    const update = await request('/api/reports/found-a/status', { token: staffToken, method: 'PATCH', body: { status } });
    assert.equal(update.response.status, 200);
  }
  const ownerNotifications = await request('/api/notifications', { token: staffToken });
  assert.equal(ownerNotifications.body.notifications[0].title, 'Your report has been marked as recovered');

  const adminToken = await signIn('admin-a@example.test');
  const notificationsBefore = await request('/api/notifications', { token: userToken });
  const overviewBefore = await request('/api/admin/overview', { token: adminToken });
  const ineligible = await request('/api/matches/lost-a-found-a/claim', { token: userToken, method: 'POST', body: { note: 'Synthetic evidence' } });
  assert.equal(ineligible.response.status, 409);
  assert.equal((await request('/api/reports/lost-a', { token: userToken })).body.report.status, 'Approved for Collection');
  assert.equal((await request('/api/notifications', { token: userToken })).body.notifications.length, notificationsBefore.body.notifications.length);
  const overviewAfter = await request('/api/admin/overview', { token: adminToken });
  assert.equal(overviewAfter.body.claims.length, overviewBefore.body.claims.length);
  assert.equal(overviewAfter.body.audits.length, overviewBefore.body.audits.length);
});

test('private claim notes require an audited admin-only read and never reach staff overviews', { concurrency: false }, async () => {
  assert.ok(createdClaimId);
  const staffToken = await signIn('staff-a@example.test');
  const forbidden = await request(`/api/admin/claims/${createdClaimId}/private-note`, { token: staffToken });
  assert.equal(forbidden.response.status, 403);

  const staffOverview = await request('/api/organization/overview', { token: staffToken });
  const staffClaim = staffOverview.body.claims.find((claim) => claim.id === createdClaimId);
  assert.ok(staffClaim);
  assert.equal('note' in staffClaim, false);
  assert.equal('userId' in staffClaim, false);
  assert.equal('reviewerId' in staffClaim, false);
  assert.equal('ownershipVerification' in staffClaim, false);
  assert.equal('reviewerNote' in staffClaim, false);
  assert.equal('proofReference' in staffClaim, false);
  assert.equal(staffClaim.lostReport.image, '/uploads/lost-a-photo');
  assert.deepEqual(staffClaim.lostReport.images, ['/uploads/lost-a-photo']);
  assert.equal('asset' in staffClaim.lostReport, false);
  assert.equal('privateIdentifierHash' in staffClaim.lostReport, false);

  const adminToken = await signIn('admin-a@example.test');
  const note = await request(`/api/admin/claims/${createdClaimId}/private-note`, { token: adminToken });
  assert.equal(note.response.status, 200);
  assert.match(note.response.headers.get('cache-control') || '', /no-store/i);
  assert.equal(typeof note.body.note, 'string');

  const refreshedStaffOverview = await request('/api/organization/overview', { token: staffToken });
  assert.equal(refreshedStaffOverview.body.audits.some((audit) => audit.action === 'claim.private_note_viewed'), false);
  const adminOverview = await request('/api/admin/overview', { token: adminToken });
  assert.equal(adminOverview.body.claims.some((claim) => 'note' in claim), false);
  assert.equal(adminOverview.body.claims.some((claim) => 'ownershipVerification' in claim), false);
  assert.equal(adminOverview.body.audits.some((audit) => 'note' in audit), false);
  const reviewAudit = adminOverview.body.audits.find((audit) => audit.action === 'claim.reviewed');
  assert.ok(reviewAudit);
  assert.equal('reviewerNote' in reviewAudit, false);
  assert.equal('proofReference' in reviewAudit, false);
});

test('admin overview never returns password hashes or internal database identifiers', { concurrency: false }, async () => {
  const token = await signIn('admin-a@example.test');
  const overview = await request('/api/admin/overview', { token });
  assert.equal(overview.response.status, 200);
  assert.ok(overview.body.users.length > 0);
  for (const user of overview.body.users) {
    assert.equal('password' in user, false);
    assert.equal('databaseId' in user, false);
  }
});
