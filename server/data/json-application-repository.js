import crypto from 'node:crypto';
import { auditSummary, canTransitionClaim, claimReviewSummary, claimSummary, hasActiveDuplicateClaim, organizationOverview } from '../services/access.js';
import { createJsonRepository } from './json-repository.js';
import { canStartClaim, canTransitionReport, hasControllingClaimForReport, isValidReportStatus } from '../../shared/workflow-transitions.js';
import { hasSufficientOwnershipVerification, normalizeOwnershipVerification } from '../../shared/ownership-verification.js';
import { isPossibleMatchPair } from '../services/matcher.js';

const CLAIM_ACTIVE = new Set(['Pending human review', 'Additional Evidence Requested']);
const USER_EDITABLE_REPORT_STATUSES = new Set(['Submitted', 'Under Review', 'Potential Match']);
const MESSAGE_MAX_LENGTH = 1500;
const MESSAGE_DUPLICATE_WINDOW_MS = 30_000;
const MATCH_RESPONSES = new Set(['yes', 'no', 'help']);
const MATCH_RESPONSE_STATUSES = Object.freeze({
  yes: 'Confirmed by customer',
  no: 'Rejected by customer',
  help: 'Help requested by customer',
});

const clone = (value) => structuredClone(value);
const now = () => new Date().toISOString();
const externalId = (record) => record?.id || null;

function reportStatusNotification(report) {
  const messages = {
    'Under Review': {
      title: 'Your report is under review',
      body: `Your ${report.type}-item report is under review.`,
    },
    'Potential Match': {
      title: 'Potential Match Found!',
      body: 'Good news! OWN_TRACE AI has identified a potential match for your reported item. Our team is reviewing the matching details. Your item is currently under review. We will notify you when there is an update.',
    },
    'Verification Required': {
      title: 'Item Verification in Progress',
      body: 'Your reported item has moved to the ownership verification stage. Our team is reviewing the available information to confirm the potential match. Please wait for further updates. You will be notified once the verification process progresses.',
    },
    'Approved for Collection': {
      title: 'Your report is approved for collection',
      body: 'Your report is approved for collection. Please follow the collection instructions shown in your account.',
    },
    Recovered: {
      title: 'Your report has been marked as recovered',
      body: 'Your report has been marked as recovered.',
    },
    Rejected: {
      title: 'Report Status Updated',
      body: 'Your reported item or potential match could not be verified. Please check your OWN_TRACE AI account for the latest status and details.',
    },
    Closed: {
      title: 'Report Closed',
      body: 'Your report or match has been closed. Please check your account for the latest updates.',
    },
  };
  return messages[report.status] || null;
}

function claimReviewNotification(status) {
  if (status !== 'Approved for Collection') return null;
  return {
    title: 'Your claim has been approved for collection',
    body: 'Your claim has been approved for collection. Please follow the collection instructions shown in your account.',
  };
}

function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    databaseId: user.id,
    name: user.name,
    email: user.email,
    password: user.password ?? null,
    role: user.role,
    orgId: user.orgId ?? null,
    organizationId: user.orgId ?? null,
    tokenVersion: Number(user.tokenVersion || 0),
    googleSub: user.googleSub ?? null,
  };
}

function cleanReport(report) {
  const { ownerId, privateIdentifierHash, moderation, ...result } = clone(report);
  return result;
}

function jsonAudit(db, values) {
  const { date = now(), visibility = 'admin_only', ...audit } = values;
  db.audits.unshift({ id: crypto.randomUUID(), date, visibility, ...audit });
}

function reportForActor(db, actor, reportId) {
  const report = db.reports.find((entry) => entry.id === reportId);
  if (!report) return null;
  if (actor.role === 'admin') return report;
  if (actor.role === 'staff') return report.orgId === actor.orgId ? report : null;
  return report.ownerId === actor.id || report.demo ? report : null;
}

function ensureAdmin(actor) {
  if (actor?.role !== 'admin') return false;
  return true;
}

function reportConversationSummary(report) {
  return {
    // A report is the stable conversation key. Keeping this explicit prevents
    // clients from inventing a second, unlinked conversation identifier.
    conversationId: report.id,
    id: report.id,
    ref: report.ref,
    item: report.item,
    type: report.type,
    status: report.status,
    image: typeof report.image === 'string' ? report.image : '',
    images: Array.isArray(report.images) ? report.images.filter((image) => typeof image === 'string').slice(0, 5) : [],
  };
}

function foundMatchSummary(report) {
  return {
    id: report.id,
    ref: report.ref,
    item: report.item,
    category: report.category,
    status: report.status,
  };
}

function messageSummary(message) {
  const deleted = Boolean(message.deletedAt);
  return {
    id: message.id,
    reportId: message.reportId,
    senderRole: message.senderRole,
    // Preserve the source record for audit retention, but never return its
    // content or attachment metadata after the sender has unsent it.
    body: deleted ? '' : message.body,
    createdAt: message.createdAt,
    readAt: message.readAt || null,
    deleted,
    attachment: !deleted && message.attachment ? {
      id: message.attachment.id,
      contentType: message.attachment.contentType,
      size: message.attachment.size,
    } : null,
  };
}

function messagesForReport(db, reportId) {
  return db.messages
    .filter((message) => message.reportId === reportId)
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
    .map(messageSummary);
}

function conversationActivity(report, messages) {
  return messages.at(-1)?.createdAt || report.updatedAt || report.createdAt || null;
}

function newestConversationFirst(a, b) {
  const byActivity = String(b.lastActivityAt || '').localeCompare(String(a.lastActivityAt || ''));
  return byActivity || a.report.ref.localeCompare(b.report.ref);
}

function normalizeMessageBody(value, { allowEmpty = false } = {}) {
  if (typeof value !== 'string') return null;
  const body = value.trim();
  return body.length <= MESSAGE_MAX_LENGTH && (body.length > 0 || allowEmpty) ? body : null;
}

function normalizeMessageAttachment(value) {
  if (!value || typeof value !== 'object') return null;
  const allowedTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
  if (typeof value.id !== 'string' || typeof value.storageKey !== 'string' || !/^[a-f0-9-]{36}\.(?:jpg|png|webp)$/i.test(value.storageKey)
    || !allowedTypes.has(value.contentType) || !Number.isInteger(value.size) || value.size < 1 || value.size > 5 * 1024 * 1024) return null;
  return { id: value.id, storageKey: value.storageKey, contentType: value.contentType, size: value.size };
}

function normalizeAssetImage(value) {
  if (!value || typeof value !== 'object') return null;
  const allowedTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
  if (typeof value.storageKey !== 'string' || !/^[a-f0-9-]{36}\.(?:jpg|png|webp)$/i.test(value.storageKey)
    || !allowedTypes.has(value.contentType) || !Number.isInteger(value.size) || value.size < 1 || value.size > 5 * 1024 * 1024) return null;
  return { storageKey: value.storageKey, contentType: value.contentType, size: value.size };
}

function assetSummary(asset) {
  const { privateIdentifier, privateIdentifierHash, image, ...safe } = asset;
  const imageMetadata = normalizeAssetImage(image);
  return {
    ...safe,
    image: imageMetadata ? { contentType: imageMetadata.contentType, size: imageMetadata.size } : null,
  };
}

function adminReportSummary(report) {
  const { ownerId, privateIdentifierHash, moderation, ...safe } = clone(report);
  return {
    ...safe,
    moderation: moderation?.state === 'suspicious'
      ? { state: 'suspicious', reason: moderation.reason, updatedAt: moderation.updatedAt }
      : null,
  };
}

function adminAssetSummary(db, asset) {
  const { ownerId, archivedAt, archivedBy, archiveReason, ...safe } = assetSummary(asset);
  const owner = db.users.find((user) => user.id === ownerId);
  const linkedReports = db.reports
    .filter((report) => report.assetId === asset.id)
    .map((report) => ({ id: report.id, ref: report.ref, type: report.type, status: report.status }));
  return {
    ...safe,
    owner: owner ? { id: owner.id, name: owner.name } : null,
    archived: Boolean(archivedAt),
    archivedAt: archivedAt || null,
    linkedReports,
  };
}

function isModerationBlocked(report) {
  return report?.moderation?.state === 'suspicious';
}

function pushNotification(db, userId, { title, body, date = now(), target = null }) {
  db.notifications.unshift({ id: crypto.randomUUID(), userId, title, body, read: false, date, ...(target ? { target } : {}) });
}

function administrators(db) {
  return db.users.filter((user) => user.role === 'admin');
}

function hasRecentDuplicateMessage(db, { reportId, senderId, body, attachment, timestamp }) {
  const threshold = Date.parse(timestamp) - MESSAGE_DUPLICATE_WINDOW_MS;
  return db.messages.some((message) => (
    !message.deletedAt
    && message.reportId === reportId
    && message.senderId === senderId
    && message.body === body
    && (message.attachment?.storageKey || null) === (attachment?.storageKey || null)
    && Date.parse(message.createdAt) >= threshold
  ));
}

function matchVerificationSummary(db, actor, verification) {
  const lost = db.reports.find((report) => report.id === verification.lostId);
  const found = db.reports.find((report) => report.id === verification.foundId);
  if (!lost || !found) return null;
  const history = (verification.history || []).map(({ status, at }) => ({ status, at }));
  const common = {
    id: verification.id,
    status: verification.status,
    response: verification.response || null,
    requestedAt: verification.requestedAt,
    respondedAt: verification.respondedAt || null,
    reviewedAt: verification.reviewedAt || null,
    history,
  };
  if (actor.role === 'admin') {
    const owner = db.users.find((user) => user.id === verification.ownerId);
    const relatedClaim = db.claims
      .filter((claim) => claim.lostId === verification.lostId && claim.foundId === verification.foundId)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
    return {
      ...common,
      lost: reportConversationSummary(lost),
      found: reportConversationSummary(found),
      owner: owner ? { id: owner.id, name: owner.name } : null,
      claim: relatedClaim ? claimSummary(relatedClaim) : null,
    };
  }
  return {
    ...common,
    lost: reportConversationSummary(lost),
    found: foundMatchSummary(found),
    // This response is already scoped to verification.ownerId === actor.id.
    // Return only the authenticated customer's stable id, not another
    // account's profile data.
    owner: { id: actor.id },
  };
}

/**
 * JSON implementation of the route-level persistence contract.  It keeps the
 * existing single-file behavior while making every endpoint use the same
 * asynchronous interface as PostgreSQL.
 */
export function createJsonApplicationRepository({ dataFile, seed, fsModule }) {
  const fileRepository = createJsonRepository({ dataFile, seed, ...(fsModule ? { fsModule } : {}) });
  const state = fileRepository.load();
  const seededAdminIndex = state.users.findIndex((user) => user.id === 'demo-admin' && user.email === 'admin@owntrace.local');
  if (seededAdminIndex !== -1) {
    state.users.splice(seededAdminIndex, 1);
    fileRepository.save();
  }

  const read = (work) => work(fileRepository.state);
  const write = (work) => fileRepository.transaction(work);

  return {
    mode: 'json',
    async healthCheck() {
      return { ok: true, mode: 'json' };
    },
    async close() {},

    async getSessionUser(id, tokenVersion) {
      return read((db) => {
        const user = db.users.find((candidate) => candidate.id === id && Number(candidate.tokenVersion || 0) === Number(tokenVersion || 0));
        return publicUser(user);
      });
    },
    async findUserByEmail(email) {
      return read((db) => publicUser(db.users.find((user) => user.email?.toLowerCase() === String(email).toLowerCase())));
    },
    async findUserByGoogleSub(googleSub) {
      return read((db) => publicUser(db.users.find((user) => user.googleSub === googleSub)));
    },
    async createSignup({ name, email, passwordHash }) {
      return write((db) => {
        if (db.users.some((user) => user.email?.toLowerCase() === email.toLowerCase())) {
          const error = new Error('An account with that email already exists.');
          error.code = 'duplicate_email';
          throw error;
        }
        const user = { id: crypto.randomUUID(), name, email: email.toLowerCase(), password: passwordHash, role: 'user', tokenVersion: 0, createdAt: now() };
        db.users.push(user);
        return publicUser(user);
      });
    },
    async createGoogleUser({ name, email, googleSub }) {
      return write((db) => {
        if (db.users.some((user) => user.googleSub === googleSub || user.email?.toLowerCase() === email.toLowerCase())) {
          const error = new Error('Google account already exists.');
          error.code = 'duplicate_google_account';
          throw error;
        }
        const user = { id: crypto.randomUUID(), name, email: email.toLowerCase(), password: null, role: 'user', orgId: null, googleSub, tokenVersion: 0, createdAt: now() };
        db.users.push(user);
        return publicUser(user);
      });
    },
    async linkGoogleAccount(actor, { email, googleSub }) {
      return write((db) => {
        const user = db.users.find((candidate) => candidate.id === actor.id);
        if (!user || user.email?.toLowerCase() !== email.toLowerCase()) return false;
        if (db.users.some((candidate) => candidate.id !== user.id && candidate.googleSub === googleSub)) {
          const error = new Error('That Google account is linked to another user.');
          error.code = 'duplicate_google_account';
          throw error;
        }
        user.googleSub = googleSub;
        jsonAudit(db, { actor: user.id, action: 'account.google_linked', record: user.id });
        return true;
      });
    },
    async changePassword(actor, passwordHash) {
      return write((db) => {
        const user = db.users.find((candidate) => candidate.id === actor.id);
        if (!user) return null;
        user.password = passwordHash;
        user.tokenVersion = Number(user.tokenVersion || 0) + 1;
        db.passwordResets = db.passwordResets.filter((entry) => entry.userId !== user.id);
        jsonAudit(db, { actor: user.id, action: 'account.password_changed', record: user.id });
        return publicUser(user);
      });
    },
    async consumePasswordReset({ tokenHash, passwordHash, currentTime = Date.now() }) {
      return write((db) => {
        const index = db.passwordResets.findIndex((entry) => entry.hash === tokenHash);
        if (index < 0) return false;
        const reset = db.passwordResets[index];
        db.passwordResets.splice(index, 1);
        const user = db.users.find((candidate) => candidate.id === reset.userId);
        if (!user || reset.expiresAt < currentTime) return false;
        user.password = passwordHash;
        user.tokenVersion = Number(user.tokenVersion || 0) + 1;
        db.passwordResets = db.passwordResets.filter((entry) => entry.userId !== user.id);
        jsonAudit(db, { actor: user.id, action: 'account.password_reset', record: user.id });
        return true;
      });
    },
    async createOAuthExchange({ hash, userId, flow, googleSub, expiresAt, returnTo }) {
      return write((db) => {
        db.oauthExchanges.push({ hash, userId, flow, googleSub, createdAt: now(), expiresAt, returnTo });
      });
    },
    async consumeOAuthExchange({ hash, expectedUserId = null, currentTime = Date.now() }) {
      return write((db) => {
        const index = db.oauthExchanges.findIndex((entry) => entry.hash === hash);
        if (index < 0) return null;
        const exchange = db.oauthExchanges[index];
        if (exchange.flow === 'link' && expectedUserId !== exchange.userId) return { requiresAuthentication: true };
        db.oauthExchanges.splice(index, 1);
        if (exchange.expiresAt < currentTime) return null;
        const user = db.users.find((candidate) => candidate.id === exchange.userId);
        return user ? { ...exchange, user: publicUser(user) } : null;
      });
    },

    async listReports(actor, type) {
      return read((db) => {
        let reports = db.reports;
        // Demo records remain available to the matcher, but never clutter a
        // customer's normal "My reports" workspace. Creating a new account is
        // therefore a safe fresh-demo path without deleting any history.
        if (actor.role === 'user') reports = reports.filter((report) => report.ownerId === actor.id && report.demo !== true);
        if (actor.role === 'staff') reports = reports.filter((report) => report.orgId === actor.orgId);
        if (type) reports = reports.filter((report) => report.type === type);
        return clone(reports);
      });
    },
    async getReport(actor, reportId) {
      return read((db) => clone(reportForActor(db, actor, reportId)));
    },
    async createReport(actor, values) {
      return write((db) => {
        const asset = values.assetId ? db.assets.find((entry) => entry.id === values.assetId) : null;
        if (values.assetId && (!asset || asset.ownerId !== actor.id || asset.archivedAt)) return null;
        const images = Array.isArray(values.images)
          ? values.images.filter((image) => typeof image === 'string' && image.startsWith('/uploads/')).slice(0, 5)
          : values.image ? [values.image] : [];
        const report = {
          id: crypto.randomUUID(),
          ref: `OT-${new Date().getFullYear().toString().slice(-2)}-${crypto.randomInt(1000, 9999)}`,
          ...values,
          ownerId: actor.id,
          orgId: actor.orgId || null,
          status: 'Submitted',
          custody: values.custody || 'With finder',
          image: images[0] || '',
          images,
          createdAt: now(),
        };
        delete report.privateIdentifier;
        db.reports.unshift(report);
        jsonAudit(db, { actor: actor.id, action: 'report.created', record: report.id, visibility: 'organization' });
        return clone(report);
      });
    },
    async updateOwnReport(actor, reportId, values) {
      return write((db) => {
        if (actor?.role !== 'user') return { kind: 'not_found' };
        const report = db.reports.find((entry) => entry.id === reportId && entry.ownerId === actor.id);
        if (!report) return { kind: 'not_found' };
        if (hasControllingClaimForReport(db, report.id)) return { kind: 'claim_workflow_active' };
        if (!USER_EDITABLE_REPORT_STATUSES.has(report.status)) return { kind: 'invalid_report_state' };
        Object.assign(report, values);
        jsonAudit(db, { actor: actor.id, action: 'report.updated', record: report.id, visibility: 'organization' });
        return { kind: 'updated', report: clone(report) };
      });
    },
    async updateReportStatus(actor, reportId, status) {
      return write((db) => {
        const report = reportForActor(db, actor, reportId);
        if (!report || !['staff', 'admin'].includes(actor.role)) return { kind: 'not_found' };
        if (!isValidReportStatus(status)) return { kind: 'invalid_status' };
        if (hasControllingClaimForReport(db, report.id)) return { kind: 'claim_workflow_active' };
        if (!canTransitionReport(report.status, status)) return { kind: 'invalid_transition' };
        const from = report.status;
        report.status = status;
        jsonAudit(db, { actor: actor.id, action: 'status.changed', record: report.id, from, to: report.status, visibility: 'organization' });
        const notification = reportStatusNotification(report);
        if (notification && report.ownerId) {
          pushNotification(db, report.ownerId, { ...notification, date: now(), target: { type: 'report', reportId: report.id } });
        }
        return { kind: 'updated', report: clone(report) };
      });
    },
    async updateMatchStatus(actor, matchId, status) {
      if (!['staff', 'admin'].includes(actor?.role)) return { kind: 'not_found' };
      if (!isValidReportStatus(status)) return { kind: 'invalid_status' };

      return write((db) => {
        const key = String(matchId || '');
        const lost = db.reports.filter((r) => r.type === 'lost' && key.startsWith(`${r.id}-`)).sort((a, b) => b.id.length - a.id.length)[0];
        const foundId = lost ? key.slice(lost.id.length + 1) : '';
        const found = db.reports.find((r) => r.id === foundId && r.type === 'found');

        if (!lost || !found) return { kind: 'not_found' };

        const timestamp = now();
        const notifiedUsers = new Set();
        const updated = [];

        for (const report of [lost, found]) {
          const from = report.status;
          if (from !== status) {
            report.status = status;
            jsonAudit(db, {
              actor: actor.id,
              action: 'match.status_changed',
              record: report.id,
              matchId,
              from,
              to: status,
              visibility: 'organization',
            });
            const notification = reportStatusNotification(report);
            if (notification && report.ownerId && !notifiedUsers.has(report.ownerId)) {
              notifiedUsers.add(report.ownerId);
              pushNotification(db, report.ownerId, {
                ...notification,
                date: timestamp,
                target: { type: 'match', matchId, reportId: report.id },
              });
            }
          }
          updated.push(clone(report));
        }

        return { kind: 'updated', reports: updated };
      });
    },
    async moderateReport(actor, reportId, { action, reason }) {
      if (!ensureAdmin(actor)) return { kind: 'not_found' };
      return write((db) => {
        const report = db.reports.find((entry) => entry.id === reportId);
        if (!report) return { kind: 'not_found' };
        const timestamp = now();
        if (action === 'flag') {
          report.moderation = { state: 'suspicious', reason, reviewedBy: actor.id, updatedAt: timestamp };
          jsonAudit(db, { actor: actor.id, action: 'report.suspicious_flagged', record: report.id, date: timestamp, visibility: 'admin_only' });
          if (report.ownerId) {
            pushNotification(db, report.ownerId, {
              title: 'Your report needs clarification',
              body: 'An administrator needs to review your report before further matching or claim requests can continue.',
              date: timestamp,
              target: { type: 'report', reportId: report.id },
            });
          }
          return { kind: 'updated', report: adminReportSummary(report) };
        }
        if (action === 'clear') {
          if (!isModerationBlocked(report)) return { kind: 'not_flagged' };
          report.moderation = null;
          jsonAudit(db, { actor: actor.id, action: 'report.suspicion_cleared', record: report.id, date: timestamp, visibility: 'admin_only' });
          return { kind: 'updated', report: adminReportSummary(report) };
        }
        return { kind: 'invalid_action' };
      });
    },
    async listMatchReports(actor) {
      return read((db) => {
        const activeReports = db.reports.filter((report) => !isModerationBlocked(report));
        if (actor?.role === 'admin') return clone(activeReports);
        if (actor?.role === 'staff') return clone(activeReports.filter((report) => report.orgId === actor.orgId));
        if (actor?.role === 'user') return clone(activeReports);
        return [];
      });
    },
    async createClaim(actor, { lostId, foundId, note }) {
      return write((db) => {
        const lost = db.reports.find((report) => report.id === lostId && report.type === 'lost');
        const found = db.reports.find((report) => report.id === foundId && report.type === 'found');
        if (!lost || !found || lost.ownerId !== actor.id) return { kind: 'not_found' };
        if (isModerationBlocked(lost) || isModerationBlocked(found)) return { kind: 'invalid_report_state' };
        if (hasActiveDuplicateClaim(db, { userId: actor.id, lostId, foundId })) return { kind: 'duplicate' };
        if (!canStartClaim(lost.status)) return { kind: 'invalid_report_state' };
        const claim = { id: crypto.randomUUID(), lostId, foundId, userId: actor.id, note: String(note || '').slice(0, 1000), status: 'Pending human review', createdAt: now() };
        db.claims.unshift(claim);
        lost.status = 'Verification Required';
        jsonAudit(db, { actor: actor.id, action: 'claim.submitted', record: claim.id, date: claim.createdAt, visibility: 'organization' });
        return { kind: 'created', claim: clone(claim) };
      });
    },
    async listAssets(actor) {
      return read((db) => clone(db.assets.filter((asset) => asset.ownerId === actor.id && !asset.archivedAt).map(assetSummary)));
    },
    async createAsset(actor, values) {
      return write((db) => {
        const { privateIdentifier, ...persistedValues } = values;
        const asset = { id: crypto.randomUUID(), ...persistedValues, ownerId: actor.id, createdAt: now() };
        db.assets.unshift(asset);
        return clone(assetSummary(asset));
      });
    },
    async getAssetImage(actor, assetId) {
      return read((db) => {
        if (actor?.role !== 'user') return null;
        const asset = db.assets.find((entry) => entry.id === assetId && entry.ownerId === actor.id && !entry.archivedAt);
        const image = asset ? normalizeAssetImage(asset.image) : null;
        return image ? clone({ attachment: image }) : null;
      });
    },
    async archiveAsset(actor, assetId, reason) {
      if (!ensureAdmin(actor)) return { kind: 'not_found' };
      return write((db) => {
        const asset = db.assets.find((entry) => entry.id === assetId);
        if (!asset) return { kind: 'not_found' };
        if (asset.archivedAt) return { kind: 'already_archived' };
        const timestamp = now();
        asset.archivedAt = timestamp;
        asset.archivedBy = actor.id;
        asset.archiveReason = reason;
        jsonAudit(db, { actor: actor.id, action: 'asset.archived', record: asset.id, date: timestamp, visibility: 'admin_only' });
        if (asset.ownerId) {
          pushNotification(db, asset.ownerId, {
            title: 'An item profile was archived',
            body: 'An administrator archived one of your item profiles after review. Contact support if you need help.',
            date: timestamp,
          });
        }
        return { kind: 'archived', asset: adminAssetSummary(db, asset) };
      });
    },
    async listNotifications(actor) {
      return read((db) => clone(db.notifications.filter((notification) => notification.userId === actor.id)));
    },
    async markNotificationRead(actor, notificationId) {
      return write((db) => {
        const notification = db.notifications.find((entry) => entry.id === notificationId && entry.userId === actor.id);
        if (notification) notification.read = true;
        return Boolean(notification);
      });
    },
    async listCustomerConversations(actor) {
      if (actor?.role !== 'user') return [];
      return read((db) => db.reports
        .filter((report) => report.ownerId === actor.id)
        .map((report) => {
          const messages = messagesForReport(db, report.id);
          return {
            report: reportConversationSummary(report),
            messages,
            latestMessage: messages.at(-1) || null,
            lastActivityAt: conversationActivity(report, messages),
            unreadCount: messages.filter((message) => !message.deleted && message.senderRole === 'admin' && !message.readAt).length,
          };
        })
        .sort(newestConversationFirst));
    },
    async listAdminConversations(actor) {
      if (actor?.role !== 'admin') return [];
      return read((db) => db.reports
        .map((report) => {
          const owner = db.users.find((user) => user.id === report.ownerId && user.role === 'user');
          if (!owner) return null;
          const messages = messagesForReport(db, report.id);
          return {
            report: { ...reportConversationSummary(report), owner: { name: owner.name } },
            latestMessage: messages.at(-1) || null,
            lastActivityAt: conversationActivity(report, messages),
            unreadCount: messages.filter((message) => !message.deleted && message.senderRole === 'user' && !message.readAt).length,
          };
        })
        .filter(Boolean)
        .sort(newestConversationFirst));
    },
    async listReportMessages(actor, reportId) {
      return read((db) => {
        const report = reportForActor(db, actor, reportId);
        if (!report || !['user', 'admin'].includes(actor?.role)) return { kind: 'not_found' };
        if (actor.role === 'user' && report.ownerId !== actor.id) return { kind: 'not_found' };
        const owner = db.users.find((user) => user.id === report.ownerId && user.role === 'user');
        if (actor.role === 'admin' && !owner) return { kind: 'not_found' };
        return {
          kind: 'ok',
          report: {
            ...reportConversationSummary(report),
            ...(actor.role === 'admin' ? { owner: { name: owner.name } } : {}),
          },
          messages: messagesForReport(db, report.id),
        };
      });
    },
    async sendReportMessage(actor, reportId, messageBody, messageAttachment = null) {
      return write((db) => {
        if (!['user', 'admin'].includes(actor?.role)) return { kind: 'forbidden' };
        const attachment = normalizeMessageAttachment(messageAttachment);
        if (messageAttachment && !attachment) return { kind: 'invalid_attachment' };
        const body = normalizeMessageBody(messageBody, { allowEmpty: Boolean(attachment) });
        if (body === null) return { kind: 'invalid_message' };
        const report = reportForActor(db, actor, reportId);
        if (!report) return { kind: 'not_found' };
        const timestamp = now();
        if (actor.role === 'admin') {
          const owner = db.users.find((user) => user.id === report.ownerId && user.role === 'user');
          if (!owner) return { kind: 'not_found' };
          if (hasRecentDuplicateMessage(db, { reportId: report.id, senderId: actor.id, body, attachment, timestamp })) return { kind: 'duplicate' };
          const message = { id: crypto.randomUUID(), reportId: report.id, senderId: actor.id, senderRole: 'admin', recipientId: owner.id, recipientRole: 'user', body, attachment, createdAt: timestamp, readAt: null };
          db.messages.push(message);
          pushNotification(db, owner.id, { title: 'Message about your report', body: `An administrator sent an update about report ${report.ref}.`, date: timestamp, target: { type: 'conversation', reportId: report.id } });
          jsonAudit(db, { actor: actor.id, action: 'report.message_sent', record: report.id, date: timestamp, visibility: 'admin_only' });
          return { kind: 'created', message: messageSummary(message) };
        }

        if (report.ownerId !== actor.id) return { kind: 'not_found' };
        const admins = administrators(db);
        if (admins.length === 0) return { kind: 'admin_unavailable' };
        if (hasRecentDuplicateMessage(db, { reportId: report.id, senderId: actor.id, body, attachment, timestamp })) return { kind: 'duplicate' };
        const message = { id: crypto.randomUUID(), reportId: report.id, senderId: actor.id, senderRole: 'user', recipientId: null, recipientRole: 'admin', body, attachment, createdAt: timestamp, readAt: null };
        db.messages.push(message);
        for (const admin of admins) {
          pushNotification(db, admin.id, { title: 'Customer reply received', body: `A customer replied about report ${report.ref}.`, date: timestamp, target: { type: 'conversation', reportId: report.id } });
        }
        jsonAudit(db, { actor: actor.id, action: 'report.message_replied', record: report.id, date: timestamp, visibility: 'admin_only' });
        return { kind: 'created', message: messageSummary(message) };
      });
    },
    async deleteReportMessage(actor, messageId) {
      return write((db) => {
        if (!['user', 'admin'].includes(actor?.role)) return { kind: 'not_found' };
        const message = db.messages.find((entry) => entry.id === messageId);
        if (!message || message.senderId !== actor.id) return { kind: 'not_found' };
        const report = reportForActor(db, actor, message.reportId);
        if (!report || (actor.role === 'user' && report.ownerId !== actor.id)) return { kind: 'not_found' };
        if (actor.role === 'admin' && !db.users.some((user) => user.id === report.ownerId && user.role === 'user')) return { kind: 'not_found' };
        if (message.deletedAt) return { kind: 'already_deleted' };

        const timestamp = now();
        message.deletedAt = timestamp;
        message.deletedBy = actor.id;
        jsonAudit(db, {
          actor: actor.id,
          action: 'report.message_deleted',
          record: report.id,
          date: timestamp,
          visibility: 'admin_only',
        });
        return { kind: 'deleted', message: messageSummary(message) };
      });
    },
    async getMessageAttachment(actor, messageId) {
      return read((db) => {
        if (!['user', 'admin'].includes(actor?.role)) return null;
        const message = db.messages.find((entry) => entry.id === messageId && !entry.deletedAt && entry.attachment);
        if (!message) return null;
        const report = db.reports.find((entry) => entry.id === message.reportId);
        if (!report || (actor.role === 'user' && report.ownerId !== actor.id)) return null;
        if (actor.role === 'admin' && !db.users.some((user) => user.id === report.ownerId && user.role === 'user')) return null;
        const attachment = normalizeMessageAttachment(message.attachment);
        return attachment ? { attachment } : null;
      });
    },
    async markReportMessagesRead(actor, reportId) {
      return write((db) => {
        if (!['user', 'admin'].includes(actor?.role)) return { kind: 'not_found' };
        const report = reportForActor(db, actor, reportId);
        if (!report) return { kind: 'not_found' };
        if (actor.role === 'user' && report.ownerId !== actor.id) return { kind: 'not_found' };
        const senderRole = actor.role === 'user' ? 'admin' : 'user';
        const timestamp = now();
        let marked = 0;
        for (const message of db.messages) {
          if (message.reportId === report.id && !message.deletedAt && message.senderRole === senderRole && !message.readAt) {
            message.readAt = timestamp;
            marked += 1;
          }
        }
        return { kind: 'updated', marked };
      });
    },
    async listMatchVerifications(actor) {
      if (!['user', 'admin'].includes(actor?.role)) return [];
      return read((db) => db.matchVerifications
        .filter((verification) => actor.role === 'admin' || verification.ownerId === actor.id)
        .map((verification) => matchVerificationSummary(db, actor, verification))
        .filter(Boolean)
        .sort((a, b) => Date.parse(b.requestedAt) - Date.parse(a.requestedAt)));
    },
    async createMatchVerification(actor, { lostId, foundId, reRequest = false }) {
      return write((db) => {
        if (!ensureAdmin(actor)) return { kind: 'forbidden' };
        const lost = db.reports.find((report) => report.id === lostId && report.type === 'lost');
        const found = db.reports.find((report) => report.id === foundId && report.type === 'found');
        const owner = lost && db.users.find((user) => user.id === lost.ownerId && user.role === 'user');
        if (!lost || !found || !owner) return { kind: 'not_found' };
        if (!isPossibleMatchPair(lost, found)) return { kind: 'ineligible' };
        const prior = db.matchVerifications.filter((verification) => verification.lostId === lost.id && verification.foundId === found.id && verification.ownerId === owner.id);
        if (prior.some((verification) => verification.status === 'Pending customer confirmation')) return { kind: 'duplicate' };
        if (prior.length > 0 && reRequest !== true) return { kind: 're_request_required' };
        const timestamp = now();
        const verification = {
          id: crypto.randomUUID(),
          lostId: lost.id,
          foundId: found.id,
          ownerId: owner.id,
          requestedBy: actor.id,
          requestedAt: timestamp,
          status: 'Pending customer confirmation',
          response: null,
          respondedAt: null,
          reviewedBy: null,
          reviewedAt: null,
          history: [{ status: 'Pending customer confirmation', at: timestamp }],
        };
        db.matchVerifications.unshift(verification);
        pushNotification(db, owner.id, { title: 'Please review a possible match', body: `An administrator asked you to review a possible match for report ${lost.ref}.`, date: timestamp, target: { type: 'match_verification', verificationId: verification.id, reportId: lost.id } });
        jsonAudit(db, { actor: actor.id, action: prior.length ? 'match.confirmation_rerequested' : 'match.confirmation_requested', record: verification.id, date: timestamp, visibility: 'admin_only' });
        return { kind: 'created', verification: matchVerificationSummary(db, actor, verification) };
      });
    },
    async respondMatchVerification(actor, verificationId, response) {
      return write((db) => {
        if (actor?.role !== 'user') return { kind: 'not_found' };
        const verification = db.matchVerifications.find((entry) => entry.id === verificationId && entry.ownerId === actor.id);
        if (!verification) return { kind: 'not_found' };
        if (!MATCH_RESPONSES.has(response)) return { kind: 'invalid_response' };
        if (verification.status !== 'Pending customer confirmation') return { kind: 'invalid_transition' };
        const lost = db.reports.find((report) => report.id === verification.lostId);
        const found = db.reports.find((report) => report.id === verification.foundId);
        if (!lost || !found || !isPossibleMatchPair(lost, found)) return { kind: 'ineligible' };
        const admins = administrators(db);
        if (admins.length === 0) return { kind: 'admin_unavailable' };
        const timestamp = now();
        verification.response = response;
        verification.status = MATCH_RESPONSE_STATUSES[response];
        verification.respondedAt = timestamp;
        verification.history.push({ status: verification.status, at: timestamp });
        for (const admin of admins) {
          pushNotification(db, admin.id, { title: 'Customer match response received', body: `A customer responded to a possible-match request for report ${lost.ref}.`, date: timestamp, target: { type: 'match_verification', verificationId: verification.id, reportId: lost.id } });
        }
        jsonAudit(db, { actor: actor.id, action: 'match.confirmation_responded', record: verification.id, date: timestamp, visibility: 'admin_only' });
        return { kind: 'updated', verification: matchVerificationSummary(db, actor, verification) };
      });
    },
    async reviewMatchVerification(actor, verificationId) {
      return write((db) => {
        if (!ensureAdmin(actor)) return { kind: 'not_found' };
        const verification = db.matchVerifications.find((entry) => entry.id === verificationId);
        if (!verification) return { kind: 'not_found' };
        if (!['Confirmed by customer', 'Rejected by customer', 'Help requested by customer'].includes(verification.status)) return { kind: 'invalid_transition' };
        const timestamp = now();
        verification.status = 'Admin reviewed';
        verification.reviewedBy = actor.id;
        verification.reviewedAt = timestamp;
        verification.history.push({ status: verification.status, at: timestamp });
        jsonAudit(db, { actor: actor.id, action: 'match.confirmation_reviewed', record: verification.id, date: timestamp, visibility: 'admin_only' });
        return { kind: 'updated', verification: matchVerificationSummary(db, actor, verification) };
      });
    },
    async getOrganizationOverview(actor) {
      if (!['staff', 'admin'].includes(actor.role)) return null;
      return read((db) => clone(organizationOverview(db, actor)));
    },
    async getAdminClaimPrivateNote(actor, claimId) {
      if (!ensureAdmin(actor)) return null;
      return write((db) => {
        const claim = db.claims.find((entry) => entry.id === claimId);
        if (!claim) return null;
        jsonAudit(db, {
          actor: actor.id,
          action: 'claim.private_note_viewed',
          record: claim.id,
          visibility: 'admin_only',
        });
        return { id: claim.id, note: typeof claim.note === 'string' ? claim.note : '' };
      });
    },
    async reviewClaim(actor, claimId, { status, verification } = {}) {
      return write((db) => {
        if (!['staff', 'admin'].includes(actor.role)) return { kind: 'not_found' };
        const claim = db.claims.find((entry) => entry.id === claimId);
        if (!claim) return { kind: 'not_found' };
        const found = db.reports.find((report) => report.id === claim.foundId);
        if (!found || (actor.role === 'staff' && found.orgId !== actor.orgId)) return { kind: 'not_found' };
        if (!canTransitionClaim(claim.status, status)) return { kind: 'invalid_transition' };
        const reviewedEvidence = normalizeOwnershipVerification(verification);
        if (!reviewedEvidence) return { kind: 'invalid_verification' };
        if (status === 'Approved for Collection' && !hasSufficientOwnershipVerification(reviewedEvidence)) {
          return { kind: 'insufficient_verification' };
        }
        const reviewedAt = now();
        claim.status = status;
        claim.reviewerId = actor.id;
        claim.reviewedAt = reviewedAt;
        claim.ownershipVerification = {
          ...reviewedEvidence,
          reviewerId: actor.id,
          recordedAt: reviewedAt,
        };
        const lost = db.reports.find((report) => report.id === claim.lostId);
        if (lost) lost.status = status === 'Additional Evidence Requested' ? 'Verification Required' : status === 'Approved for Collection' ? 'Approved for Collection' : status === 'Rejected' ? 'Rejected' : 'Disputed';
        const notification = claimReviewNotification(status);
        if (notification && claim.userId) {
          db.notifications.unshift({ id: crypto.randomUUID(), userId: claim.userId, ...notification, read: false, date: claim.reviewedAt });
        }
        jsonAudit(db, { actor: actor.id, action: 'claim.reviewed', record: claim.id, status, reviewMethod: 'structured_ownership_checklist', date: claim.reviewedAt, visibility: 'organization' });
        return { kind: 'updated', claim: claimSummary(claim) };
      });
    },
    async createHandover(actor, reportId, values) {
      return write((db) => {
        const report = reportForActor(db, actor, reportId);
        if (!report || !['staff', 'admin'].includes(actor.role)) return null;
        const handover = { id: crypto.randomUUID(), reportId: report.id, ...values, staffId: actor.id, date: values.date || now() };
        db.handover.unshift(handover);
        report.custody = `Deposited with ${handover.authority}`;
        jsonAudit(db, { actor: actor.id, action: 'authority.deposit', record: report.id, date: handover.date, visibility: 'organization' });
        return clone(handover);
      });
    },
    async issuePasswordReset(actor, userId, { hash, expiresAt }) {
      if (!ensureAdmin(actor)) return null;
      return write((db) => {
        const user = db.users.find((candidate) => candidate.id === userId);
        if (!user) return null;
        const timestamp = Date.now();
        db.passwordResets = db.passwordResets.filter((entry) => entry.expiresAt > timestamp && entry.userId !== user.id);
        db.passwordResets.push({ hash, userId: user.id, createdBy: actor.id, createdAt: new Date(timestamp).toISOString(), expiresAt });
        jsonAudit(db, { actor: actor.id, action: 'account.password_reset_initiated', record: user.id, date: new Date(timestamp).toISOString() });
        return true;
      });
    },
    async getAdminOverview(actor) {
      if (!ensureAdmin(actor)) return null;
      return read((db) => ({
        users: db.users.map(publicUser),
        organizations: clone(db.organizations),
        reports: db.reports.map((report) => ({
          ...adminReportSummary(report),
          contactable: db.users.some((user) => user.id === report.ownerId && user.role === 'user'),
        })),
        assets: db.assets.map((asset) => adminAssetSummary(db, asset)),
        claims: db.claims.map((claim) => claimReviewSummary(db, claim)),
        audits: db.audits.slice(0, 100).map((audit) => auditSummary(audit, { includeActor: true })),
        handover: clone(db.handover),
        analytics: {
          lost: db.reports.filter((report) => report.type === 'lost').length,
          found: db.reports.filter((report) => report.type === 'found').length,
          recovered: db.reports.filter((report) => report.status === 'Recovered').length,
          pendingClaims: db.claims.filter((claim) => CLAIM_ACTIVE.has(claim.status) && claim.status === 'Pending human review').length,
        },
      }));
    },
    async updateAdminUser(actor, userId, { role, orgId }) {
      if (!ensureAdmin(actor)) return { kind: 'not_found' };
      return write((db) => {
        const user = db.users.find((candidate) => candidate.id === userId);
        if (!user) return { kind: 'not_found' };
        if (user.id === actor.id && role !== 'admin') return { kind: 'self_demotion' };
        if (user.role === 'admin' && role !== 'admin' && db.users.filter((candidate) => candidate.role === 'admin').length <= 1) return { kind: 'last_admin' };
        if (role === 'staff' && !db.organizations.some((organization) => organization.id === orgId)) return { kind: 'invalid_organization' };
        const from = user.role;
        user.role = role;
        user.orgId = role === 'staff' ? orgId : null;
        jsonAudit(db, { actor: actor.id, action: 'user.role_changed', record: user.id, from, to: role });
        return { kind: 'updated', user: publicUser(user) };
      });
    },
    async createOrganization(actor, values) {
      if (!ensureAdmin(actor)) return null;
      return write((db) => {
        const organization = { id: crypto.randomUUID(), ...values, createdAt: now() };
        db.organizations.push(organization);
        jsonAudit(db, { actor: actor.id, action: 'organization.created', record: organization.id, date: organization.createdAt });
        return clone(organization);
      });
    },
    async updateOrganization(actor, organizationId, values) {
      if (!ensureAdmin(actor)) return null;
      return write((db) => {
        const organization = db.organizations.find((entry) => entry.id === organizationId);
        if (!organization) return null;
        Object.assign(organization, values);
        jsonAudit(db, { actor: actor.id, action: 'organization.updated', record: organization.id });
        return clone(organization);
      });
    },
  };
}

export const __testOnly = { cleanReport, publicUser, externalId };
