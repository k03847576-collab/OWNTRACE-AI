import crypto from 'node:crypto';
import dns from 'node:dns';
import { MongoClient } from 'mongodb';
import { auditSummary, canTransitionClaim, claimReviewSummary, claimSummary, hasActiveDuplicateClaim, organizationOverview } from '../services/access.js';
import { canStartClaim, canTransitionReport, hasControllingClaimForReport, isValidReportStatus } from '../../shared/workflow-transitions.js';
import { hasSufficientOwnershipVerification, normalizeOwnershipVerification } from '../../shared/ownership-verification.js';
import { isPossibleMatchPair } from '../services/matcher.js';
import { assertApplicationRepository } from './repository.js';

// Resolve Windows DNS issues with SRV lookup
try {
  dns.setServers(['8.8.8.8', '1.1.1.1']);
} catch {
  // Best effort fallback
}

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
    id: user.id || user._id,
    databaseId: user.id || user._id,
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

function cleanDoc(doc) {
  if (!doc) return null;
  const { _id, ...rest } = clone(doc);
  return { id: doc.id || _id, ...rest };
}

function reportConversationSummary(report) {
  return {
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
  const { privateIdentifier, privateIdentifierHash, image, _id, ...safe } = asset;
  const imageMetadata = normalizeAssetImage(image);
  return {
    id: asset.id || _id,
    ...safe,
    image: imageMetadata ? { contentType: imageMetadata.contentType, size: imageMetadata.size } : null,
  };
}

function adminReportSummary(report) {
  const { ownerId, privateIdentifierHash, moderation, _id, ...safe } = clone(report);
  return {
    id: report.id || _id,
    ...safe,
    moderation: moderation?.state === 'suspicious'
      ? { state: 'suspicious', reason: moderation.reason, updatedAt: moderation.updatedAt }
      : null,
  };
}

function isModerationBlocked(report) {
  return report?.moderation?.state === 'suspicious';
}

function ensureAdmin(actor) {
  return actor?.role === 'admin';
}

export class MongoApplicationRepository {
  #client;
  #db;

  constructor({ client, db }) {
    this.#client = client;
    this.#db = db;
  }

  get mode() {
    return 'mongodb';
  }

  get db() {
    return this.#db;
  }

  async #withTransaction(fn) {
    const session = this.#client.startSession();
    try {
      let result;
      await session.withTransaction(async () => {
        result = await fn(session);
      });
      return result;
    } catch (error) {
      if (error.code === 20 || error.message?.includes('Transaction') || error.message?.includes('replica set')) {
        return fn(null);
      }
      throw error;
    } finally {
      await session.endSession();
    }
  }

  async healthCheck() {
    try {
      await this.#db.command({ ping: 1 });
      return { ok: true, mode: 'mongodb' };
    } catch (error) {
      return { ok: false, mode: 'mongodb', error: error.message };
    }
  }

  async close() {
    await this.#client.close();
  }

  async #audit(values, session = null) {
    const { date = now(), visibility = 'admin_only', ...audit } = values;
    const record = { _id: crypto.randomUUID(), id: crypto.randomUUID(), date, visibility, ...audit };
    await this.#db.collection('audits').insertOne(record, session ? { session } : {});
  }

  async #pushNotification(userId, { title, body, date = now(), target = null }, session = null) {
    const doc = { _id: crypto.randomUUID(), id: crypto.randomUUID(), userId, title, body, read: false, date, ...(target ? { target } : {}) };
    await this.#db.collection('notifications').insertOne(doc, session ? { session } : {});
  }

  async #reportForActor(actor, reportId) {
    const report = await this.#db.collection('reports').findOne({ $or: [{ id: reportId }, { _id: reportId }] });
    if (!report) return null;
    const clean = cleanDoc(report);
    if (actor.role === 'admin') return clean;
    if (actor.role === 'staff') return clean.orgId === actor.orgId ? clean : null;
    return clean.ownerId === actor.id || clean.demo ? clean : null;
  }

  async getSessionUser(id, tokenVersion) {
    const expectedVersion = Number(tokenVersion || 0);
    const tokenVersionFilter = expectedVersion === 0
      ? { $or: [{ tokenVersion: 0 }, { tokenVersion: { $exists: false } }, { tokenVersion: null }] }
      : { tokenVersion: expectedVersion };

    const user = await this.#db.collection('users').findOne({
      $and: [
        { $or: [{ id }, { _id: id }] },
        tokenVersionFilter,
      ],
    });
    return publicUser(user);
  }

  async findUserByEmail(email) {
    const user = await this.#db.collection('users').findOne({
      email: { $regex: new RegExp(`^${String(email).trim()}$`, 'i') },
    });
    return publicUser(user);
  }

  async findUserByGoogleSub(googleSub) {
    const user = await this.#db.collection('users').findOne({ googleSub });
    return publicUser(user);
  }

  async createSignup({ name, email, passwordHash }) {
    const normalizedEmail = email.toLowerCase();
    const existing = await this.#db.collection('users').findOne({ email: { $regex: new RegExp(`^${normalizedEmail}$`, 'i') } });
    if (existing) {
      const error = new Error('An account with that email already exists.');
      error.code = 'duplicate_email';
      throw error;
    }
    const id = crypto.randomUUID();
    const user = { _id: id, id, name, email: normalizedEmail, password: passwordHash, role: 'user', tokenVersion: 0, createdAt: now() };
    await this.#db.collection('users').insertOne(user);
    return publicUser(user);
  }

  async createGoogleUser({ name, email, googleSub }) {
    const normalizedEmail = email.toLowerCase();
    const existing = await this.#db.collection('users').findOne({
      $or: [{ googleSub }, { email: { $regex: new RegExp(`^${normalizedEmail}$`, 'i') } }],
    });
    if (existing) {
      const error = new Error('Google account already exists.');
      error.code = 'duplicate_google_account';
      throw error;
    }
    const id = crypto.randomUUID();
    const user = { _id: id, id, name, email: normalizedEmail, password: null, role: 'user', orgId: null, googleSub, tokenVersion: 0, createdAt: now() };
    await this.#db.collection('users').insertOne(user);
    return publicUser(user);
  }

  async linkGoogleAccount(actor, { email, googleSub }) {
    return this.#withTransaction(async (session) => {
      const user = await this.#db.collection('users').findOne({ $or: [{ id: actor.id }, { _id: actor.id }] }, { session });
      if (!user || user.email?.toLowerCase() !== email.toLowerCase()) return false;
      const other = await this.#db.collection('users').findOne({
        $and: [
          { $or: [{ id: { $ne: user.id } }, { _id: { $ne: user._id } }] },
          { googleSub },
        ],
      }, { session });
      if (other) {
        const error = new Error('That Google account is linked to another user.');
        error.code = 'duplicate_google_account';
        throw error;
      }
      await this.#db.collection('users').updateOne({ _id: user._id }, { $set: { googleSub } }, { session });
      await this.#audit({ actor: user.id, action: 'account.google_linked', record: user.id }, session);
      return true;
    });
  }

  async changePassword(actor, passwordHash) {
    return this.#withTransaction(async (session) => {
      const user = await this.#db.collection('users').findOne({ $or: [{ id: actor.id }, { _id: actor.id }] }, { session });
      if (!user) return null;
      const nextTokenVersion = Number(user.tokenVersion || 0) + 1;
      await this.#db.collection('users').updateOne({ _id: user._id }, { $set: { password: passwordHash, tokenVersion: nextTokenVersion } }, { session });
      await this.#db.collection('passwordResets').deleteMany({ userId: user.id }, { session });
      await this.#audit({ actor: user.id, action: 'account.password_changed', record: user.id }, session);
      return publicUser({ ...user, password: passwordHash, tokenVersion: nextTokenVersion });
    });
  }

  async consumePasswordReset({ tokenHash, passwordHash, currentTime = Date.now() }) {
    return this.#withTransaction(async (session) => {
      const reset = await this.#db.collection('passwordResets').findOne({ hash: tokenHash }, { session });
      if (!reset) return false;
      await this.#db.collection('passwordResets').deleteOne({ _id: reset._id }, { session });
      if (reset.expiresAt < currentTime) return false;
      const user = await this.#db.collection('users').findOne({ $or: [{ id: reset.userId }, { _id: reset.userId }] }, { session });
      if (!user) return false;
      const nextTokenVersion = Number(user.tokenVersion || 0) + 1;
      await this.#db.collection('users').updateOne({ _id: user._id }, { $set: { password: passwordHash, tokenVersion: nextTokenVersion } }, { session });
      await this.#db.collection('passwordResets').deleteMany({ userId: user.id }, { session });
      await this.#audit({ actor: user.id, action: 'account.password_reset', record: user.id }, session);
      return true;
    });
  }

  async createOAuthExchange({ hash, userId, flow, googleSub, expiresAt, returnTo }) {
    await this.#db.collection('oauthExchanges').insertOne({
      _id: hash, hash, userId, flow, googleSub, createdAt: now(), expiresAt, returnTo,
    });
  }

  async consumeOAuthExchange({ hash, expectedUserId = null, currentTime = Date.now() }) {
    return this.#withTransaction(async (session) => {
      const exchange = await this.#db.collection('oauthExchanges').findOne({ hash }, { session });
      if (!exchange) return null;
      if (exchange.flow === 'link' && expectedUserId !== exchange.userId) return { requiresAuthentication: true };
      await this.#db.collection('oauthExchanges').deleteOne({ _id: exchange._id }, { session });
      if (exchange.expiresAt < currentTime) return null;
      const user = await this.#db.collection('users').findOne({ $or: [{ id: exchange.userId }, { _id: exchange.userId }] }, { session });
      return user ? { ...cleanDoc(exchange), user: publicUser(user) } : null;
    });
  }

  async listReports(actor, type) {
    const query = {};
    if (actor.role === 'user') {
      query.ownerId = actor.id;
      query.demo = { $ne: true };
    } else if (actor.role === 'staff') {
      query.orgId = actor.orgId;
    }
    if (type) query.type = type;
    const reports = await this.#db.collection('reports').find(query).toArray();
    return reports.map(cleanDoc);
  }

  async getReport(actor, reportId) {
    return this.#reportForActor(actor, reportId);
  }

  async createReport(actor, values) {
    return this.#withTransaction(async (session) => {
      if (values.assetId) {
        const asset = await this.#db.collection('assets').findOne({ $or: [{ id: values.assetId }, { _id: values.assetId }] }, { session });
        if (!asset || asset.ownerId !== actor.id || asset.archivedAt) return null;
      }
      const images = Array.isArray(values.images)
        ? values.images.filter((image) => typeof image === 'string' && image.startsWith('/uploads/')).slice(0, 5)
        : values.image ? [values.image] : [];
      const id = crypto.randomUUID();
      const report = {
        _id: id,
        id,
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
      await this.#db.collection('reports').insertOne(report, { session });
      await this.#audit({ actor: actor.id, action: 'report.created', record: report.id, visibility: 'organization' }, session);
      return cleanDoc(report);
    });
  }

  async updateOwnReport(actor, reportId, values) {
    if (actor?.role !== 'user') return { kind: 'not_found' };
    return this.#withTransaction(async (session) => {
      const report = await this.#db.collection('reports').findOne({ $or: [{ id: reportId }, { _id: reportId }], ownerId: actor.id }, { session });
      if (!report) return { kind: 'not_found' };
      const activeClaim = await this.#db.collection('claims').findOne({
        $or: [{ lostId: report.id }, { foundId: report.id }],
        status: { $in: Array.from(CLAIM_ACTIVE) },
      }, { session });
      if (activeClaim) return { kind: 'claim_workflow_active' };
      if (!USER_EDITABLE_REPORT_STATUSES.has(report.status)) return { kind: 'invalid_report_state' };

      await this.#db.collection('reports').updateOne({ _id: report._id }, { $set: values }, { session });
      await this.#audit({ actor: actor.id, action: 'report.updated', record: report.id, visibility: 'organization' }, session);
      return { kind: 'updated', report: cleanDoc({ ...report, ...values }) };
    });
  }

  async updateReportStatus(actor, reportId, status) {
    if (!['staff', 'admin'].includes(actor?.role)) return { kind: 'not_found' };
    if (!isValidReportStatus(status)) return { kind: 'invalid_status' };

    return this.#withTransaction(async (session) => {
      const report = await this.#reportForActor(actor, reportId);
      if (!report) return { kind: 'not_found' };
      const activeClaim = await this.#db.collection('claims').findOne({
        $or: [{ lostId: report.id }, { foundId: report.id }],
        status: { $in: Array.from(CLAIM_ACTIVE) },
      }, { session });
      if (activeClaim) return { kind: 'claim_workflow_active' };
      if (!canTransitionReport(report.status, status)) return { kind: 'invalid_transition' };

      const from = report.status;
      await this.#db.collection('reports').updateOne({ $or: [{ id: report.id }, { _id: report.id }] }, { $set: { status } }, { session });
      await this.#audit({ actor: actor.id, action: 'status.changed', record: report.id, from, to: status, visibility: 'organization' }, session);
      const updatedReport = { ...report, status };
      const notification = reportStatusNotification(updatedReport);
      if (notification && report.ownerId) {
        await this.#pushNotification(report.ownerId, { ...notification, date: now(), target: { type: 'report', reportId: report.id } }, session);
      }
      return { kind: 'updated', report: cleanDoc(updatedReport) };
    });
  }

  async updateMatchStatus(actor, matchId, status) {
    if (!['staff', 'admin'].includes(actor?.role)) return { kind: 'not_found' };
    if (!isValidReportStatus(status)) return { kind: 'invalid_status' };

    return this.#withTransaction(async (session) => {
      const key = String(matchId || '');
      const reports = await this.#db.collection('reports').find({
        'moderation.state': { $ne: 'suspicious' },
      }).toArray();

      const lost = reports.filter((r) => r.type === 'lost' && key.startsWith(`${r.id}-`)).sort((a, b) => b.id.length - a.id.length)[0];
      const foundId = lost ? key.slice(lost.id.length + 1) : '';
      const found = reports.find((r) => r.id === foundId && r.type === 'found');

      if (!lost || !found) return { kind: 'not_found' };

      const timestamp = now();
      const notifiedUsers = new Set();
      const updated = [];

      for (const report of [lost, found]) {
        const from = report.status;
        if (from !== status) {
          await this.#db.collection('reports').updateOne({ $or: [{ id: report.id }, { _id: report.id }] }, { $set: { status } }, { session });
          await this.#audit({
            actor: actor.id,
            action: 'match.status_changed',
            record: report.id,
            matchId,
            from,
            to: status,
            visibility: 'organization',
          }, session);
          const notification = reportStatusNotification({ ...report, status });
          if (notification && report.ownerId && !notifiedUsers.has(report.ownerId)) {
            notifiedUsers.add(report.ownerId);
            await this.#pushNotification(report.ownerId, {
              ...notification,
              date: timestamp,
              target: { type: 'match', matchId, reportId: report.id },
            }, session);
          }
        }
        updated.push(cleanDoc({ ...report, status }));
      }

      return { kind: 'updated', reports: updated };
    });
  }

  async moderateReport(actor, reportId, { action, reason }) {
    if (!ensureAdmin(actor)) return { kind: 'not_found' };
    return this.#withTransaction(async (session) => {
      const report = await this.#db.collection('reports').findOne({ $or: [{ id: reportId }, { _id: reportId }] }, { session });
      if (!report) return { kind: 'not_found' };
      const timestamp = now();
      if (action === 'flag') {
        const moderation = { state: 'suspicious', reason, reviewedBy: actor.id, updatedAt: timestamp };
        await this.#db.collection('reports').updateOne({ _id: report._id }, { $set: { moderation } }, { session });
        await this.#audit({ actor: actor.id, action: 'report.suspicious_flagged', record: report.id, date: timestamp, visibility: 'admin_only' }, session);
        if (report.ownerId) {
          await this.#pushNotification(report.ownerId, {
            title: 'Your report needs clarification',
            body: 'An administrator needs to review your report before further matching or claim requests can continue.',
            date: timestamp,
            target: { type: 'report', reportId: report.id },
          }, session);
        }
        return { kind: 'updated', report: adminReportSummary({ ...report, moderation }) };
      }
      if (action === 'clear') {
        if (!isModerationBlocked(report)) return { kind: 'not_flagged' };
        await this.#db.collection('reports').updateOne({ _id: report._id }, { $set: { moderation: null } }, { session });
        await this.#audit({ actor: actor.id, action: 'report.suspicion_cleared', record: report.id, date: timestamp, visibility: 'admin_only' }, session);
        return { kind: 'updated', report: adminReportSummary({ ...report, moderation: null }) };
      }
      return { kind: 'invalid_action' };
    });
  }

  async listMatchReports(actor) {
    const query = { 'moderation.state': { $ne: 'suspicious' } };
    if (actor?.role === 'staff') {
      query.orgId = actor.orgId;
    }
    const reports = await this.#db.collection('reports').find(query).toArray();
    return reports.map(cleanDoc);
  }

  async createClaim(actor, { lostId, foundId, note }) {
    return this.#withTransaction(async (session) => {
      const lost = await this.#db.collection('reports').findOne({ $or: [{ id: lostId }, { _id: lostId }], type: 'lost' }, { session });
      const found = await this.#db.collection('reports').findOne({ $or: [{ id: foundId }, { _id: foundId }], type: 'found' }, { session });
      if (!lost || !found || lost.ownerId !== actor.id) return { kind: 'not_found' };
      if (isModerationBlocked(lost) || isModerationBlocked(found)) return { kind: 'invalid_report_state' };

      const duplicate = await this.#db.collection('claims').findOne({
        userId: actor.id,
        lostId: lost.id,
        foundId: found.id,
        status: { $in: Array.from(CLAIM_ACTIVE) },
      }, { session });
      if (duplicate) return { kind: 'duplicate' };
      if (!canStartClaim(lost.status)) return { kind: 'invalid_report_state' };

      const claimId = crypto.randomUUID();
      const claim = {
        _id: claimId,
        id: claimId,
        lostId: lost.id,
        foundId: found.id,
        userId: actor.id,
        note: String(note || '').slice(0, 1000),
        status: 'Pending human review',
        createdAt: now(),
      };
      await this.#db.collection('claims').insertOne(claim, { session });
      await this.#db.collection('reports').updateOne({ _id: lost._id }, { $set: { status: 'Verification Required' } }, { session });
      await this.#audit({ actor: actor.id, action: 'claim.submitted', record: claim.id, date: claim.createdAt, visibility: 'organization' }, session);
      return { kind: 'created', claim: cleanDoc(claim) };
    });
  }

  async listAssets(actor) {
    const assets = await this.#db.collection('assets').find({ ownerId: actor.id, archivedAt: { $in: [null, false] } }).toArray();
    return assets.map(assetSummary);
  }

  async createAsset(actor, values) {
    const { privateIdentifier, ...persistedValues } = values;
    const id = crypto.randomUUID();
    const asset = { _id: id, id, ...persistedValues, ownerId: actor.id, createdAt: now() };
    await this.#db.collection('assets').insertOne(asset);
    return assetSummary(asset);
  }

  async getAssetImage(actor, assetId) {
    if (actor?.role !== 'user') return null;
    const asset = await this.#db.collection('assets').findOne({
      $or: [{ id: assetId }, { _id: assetId }],
      ownerId: actor.id,
      archivedAt: { $in: [null, false] },
    });
    const image = asset ? normalizeAssetImage(asset.image) : null;
    return image ? { attachment: image } : null;
  }

  async archiveAsset(actor, assetId, reason) {
    if (!ensureAdmin(actor)) return { kind: 'not_found' };
    return this.#withTransaction(async (session) => {
      const asset = await this.#db.collection('assets').findOne({ $or: [{ id: assetId }, { _id: assetId }] }, { session });
      if (!asset) return { kind: 'not_found' };
      if (asset.archivedAt) return { kind: 'already_archived' };
      const timestamp = now();
      await this.#db.collection('assets').updateOne(
        { _id: asset._id },
        { $set: { archivedAt: timestamp, archivedBy: actor.id, archiveReason: reason } },
        { session }
      );
      await this.#audit({ actor: actor.id, action: 'asset.archived', record: asset.id, date: timestamp, visibility: 'admin_only' }, session);
      if (asset.ownerId) {
        await this.#pushNotification(asset.ownerId, {
          title: 'An item profile was archived',
          body: 'An administrator archived one of your item profiles after review. Contact support if you need help.',
          date: timestamp,
        }, session);
      }
      const owner = await this.#db.collection('users').findOne({ $or: [{ id: asset.ownerId }, { _id: asset.ownerId }] }, { session });
      const linkedReports = await this.#db.collection('reports').find({ assetId: asset.id }, { session }).toArray();
      return {
        kind: 'archived',
        asset: {
          ...assetSummary(asset),
          owner: owner ? { id: owner.id, name: owner.name } : null,
          archived: true,
          archivedAt: timestamp,
          linkedReports: linkedReports.map((r) => ({ id: r.id, ref: r.ref, type: r.type, status: r.status })),
        },
      };
    });
  }

  async listNotifications(actor) {
    const notifications = await this.#db.collection('notifications').find({ userId: actor.id }).sort({ date: -1 }).toArray();
    return notifications.map(cleanDoc);
  }

  async markNotificationRead(actor, notificationId) {
    const result = await this.#db.collection('notifications').updateOne(
      { $or: [{ id: notificationId }, { _id: notificationId }], userId: actor.id },
      { $set: { read: true } }
    );
    return result.matchedCount > 0;
  }

  async listCustomerConversations(actor) {
    if (actor?.role !== 'user') return [];
    const reports = await this.#db.collection('reports').find({ ownerId: actor.id }).toArray();
    const conversations = [];
    for (const report of reports) {
      const messages = (await this.#db.collection('messages').find({ reportId: report.id }).sort({ createdAt: 1 }).toArray()).map(messageSummary);
      conversations.push({
        report: reportConversationSummary(report),
        messages,
        latestMessage: messages.at(-1) || null,
        lastActivityAt: conversationActivity(report, messages),
        unreadCount: messages.filter((m) => !m.deleted && m.senderRole === 'admin' && !m.readAt).length,
      });
    }
    return conversations.sort(newestConversationFirst);
  }

  async listAdminConversations(actor) {
    if (actor?.role !== 'admin') return [];
    const reports = await this.#db.collection('reports').find({}).toArray();
    const conversations = [];
    for (const report of reports) {
      const owner = await this.#db.collection('users').findOne({ $or: [{ id: report.ownerId }, { _id: report.ownerId }], role: 'user' });
      if (!owner) continue;
      const messages = (await this.#db.collection('messages').find({ reportId: report.id }).sort({ createdAt: 1 }).toArray()).map(messageSummary);
      conversations.push({
        report: { ...reportConversationSummary(report), owner: { name: owner.name } },
        latestMessage: messages.at(-1) || null,
        lastActivityAt: conversationActivity(report, messages),
        unreadCount: messages.filter((m) => !m.deleted && m.senderRole === 'user' && !m.readAt).length,
      });
    }
    return conversations.sort(newestConversationFirst);
  }

  async listReportMessages(actor, reportId) {
    const report = await this.#reportForActor(actor, reportId);
    if (!report || !['user', 'admin'].includes(actor?.role)) return { kind: 'not_found' };
    if (actor.role === 'user' && report.ownerId !== actor.id) return { kind: 'not_found' };
    const owner = await this.#db.collection('users').findOne({ $or: [{ id: report.ownerId }, { _id: report.ownerId }], role: 'user' });
    if (actor.role === 'admin' && !owner) return { kind: 'not_found' };
    const messages = (await this.#db.collection('messages').find({ reportId: report.id }).sort({ createdAt: 1 }).toArray()).map(messageSummary);
    return {
      kind: 'ok',
      report: {
        ...reportConversationSummary(report),
        ...(actor.role === 'admin' ? { owner: { name: owner.name } } : {}),
      },
      messages,
    };
  }

  async sendReportMessage(actor, reportId, messageBody, messageAttachment = null) {
    if (!['user', 'admin'].includes(actor?.role)) return { kind: 'forbidden' };
    const attachment = normalizeMessageAttachment(messageAttachment);
    if (messageAttachment && !attachment) return { kind: 'invalid_attachment' };
    const body = normalizeMessageBody(messageBody, { allowEmpty: Boolean(attachment) });
    if (body === null) return { kind: 'invalid_message' };
    const report = await this.#reportForActor(actor, reportId);
    if (!report) return { kind: 'not_found' };

    return this.#withTransaction(async (session) => {
      const timestamp = now();
      const duplicateThreshold = new Date(Date.now() - MESSAGE_DUPLICATE_WINDOW_MS).toISOString();
      const duplicate = await this.#db.collection('messages').findOne({
        reportId: report.id,
        senderId: actor.id,
        body,
        'attachment.storageKey': attachment?.storageKey || null,
        deletedAt: null,
        createdAt: { $gte: duplicateThreshold },
      }, { session });
      if (duplicate) return { kind: 'duplicate' };

      if (actor.role === 'admin') {
        const owner = await this.#db.collection('users').findOne({ $or: [{ id: report.ownerId }, { _id: report.ownerId }], role: 'user' }, { session });
        if (!owner) return { kind: 'not_found' };
        const id = crypto.randomUUID();
        const message = { _id: id, id, reportId: report.id, senderId: actor.id, senderRole: 'admin', recipientId: owner.id, recipientRole: 'user', body, attachment, createdAt: timestamp, readAt: null };
        await this.#db.collection('messages').insertOne(message, { session });
        await this.#pushNotification(owner.id, { title: 'Message about your report', body: `An administrator sent an update about report ${report.ref}.`, date: timestamp, target: { type: 'conversation', reportId: report.id } }, session);
        await this.#audit({ actor: actor.id, action: 'report.message_sent', record: report.id, date: timestamp, visibility: 'admin_only' }, session);
        return { kind: 'created', message: messageSummary(message) };
      }

      if (report.ownerId !== actor.id) return { kind: 'not_found' };
      const admins = await this.#db.collection('users').find({ role: 'admin' }, { session }).toArray();
      if (admins.length === 0) return { kind: 'admin_unavailable' };
      const id = crypto.randomUUID();
      const message = { _id: id, id, reportId: report.id, senderId: actor.id, senderRole: 'user', recipientId: null, recipientRole: 'admin', body, attachment, createdAt: timestamp, readAt: null };
      await this.#db.collection('messages').insertOne(message, { session });
      for (const admin of admins) {
        await this.#pushNotification(admin.id, { title: 'Customer reply received', body: `A customer replied about report ${report.ref}.`, date: timestamp, target: { type: 'conversation', reportId: report.id } }, session);
      }
      await this.#audit({ actor: actor.id, action: 'report.message_replied', record: report.id, date: timestamp, visibility: 'admin_only' }, session);
      return { kind: 'created', message: messageSummary(message) };
    });
  }

  async deleteReportMessage(actor, messageId) {
    if (!['user', 'admin'].includes(actor?.role)) return { kind: 'not_found' };
    return this.#withTransaction(async (session) => {
      const message = await this.#db.collection('messages').findOne({ $or: [{ id: messageId }, { _id: messageId }] }, { session });
      if (!message || message.senderId !== actor.id) return { kind: 'not_found' };
      const report = await this.#reportForActor(actor, message.reportId);
      if (!report || (actor.role === 'user' && report.ownerId !== actor.id)) return { kind: 'not_found' };
      if (actor.role === 'admin') {
        const owner = await this.#db.collection('users').findOne({ $or: [{ id: report.ownerId }, { _id: report.ownerId }], role: 'user' }, { session });
        if (!owner) return { kind: 'not_found' };
      }
      if (message.deletedAt) return { kind: 'already_deleted' };
      const timestamp = now();
      await this.#db.collection('messages').updateOne({ _id: message._id }, { $set: { deletedAt: timestamp, deletedBy: actor.id } }, { session });
      await this.#audit({ actor: actor.id, action: 'report.message_deleted', record: report.id, date: timestamp, visibility: 'admin_only' }, session);
      return { kind: 'deleted', message: messageSummary({ ...message, deletedAt: timestamp, deletedBy: actor.id }) };
    });
  }

  async getMessageAttachment(actor, messageId) {
    if (!['user', 'admin'].includes(actor?.role)) return null;
    const message = await this.#db.collection('messages').findOne({
      $or: [{ id: messageId }, { _id: messageId }],
      deletedAt: null,
      attachment: { $ne: null },
    });
    if (!message) return null;
    const report = await this.#reportForActor(actor, message.reportId);
    if (!report || (actor.role === 'user' && report.ownerId !== actor.id)) return null;
    if (actor.role === 'admin') {
      const owner = await this.#db.collection('users').findOne({ $or: [{ id: report.ownerId }, { _id: report.ownerId }], role: 'user' });
      if (!owner) return null;
    }
    const attachment = normalizeMessageAttachment(message.attachment);
    return attachment ? { attachment } : null;
  }

  async markReportMessagesRead(actor, reportId) {
    if (!['user', 'admin'].includes(actor?.role)) return { kind: 'not_found' };
    const report = await this.#reportForActor(actor, reportId);
    if (!report) return { kind: 'not_found' };
    if (actor.role === 'user' && report.ownerId !== actor.id) return { kind: 'not_found' };
    const senderRole = actor.role === 'user' ? 'admin' : 'user';
    const timestamp = now();
    const result = await this.#db.collection('messages').updateMany(
      { reportId: report.id, deletedAt: null, senderRole, readAt: null },
      { $set: { readAt: timestamp } }
    );
    return { kind: 'updated', marked: result.modifiedCount };
  }

  async listMatchVerifications(actor) {
    if (!['user', 'admin'].includes(actor?.role)) return [];
    const query = actor.role === 'admin' ? {} : { ownerId: actor.id };
    const list = await this.#db.collection('matchVerifications').find(query).sort({ requestedAt: -1 }).toArray();
    const results = [];
    for (const v of list) {
      const lost = await this.#db.collection('reports').findOne({ $or: [{ id: v.lostId }, { _id: v.lostId }] });
      const found = await this.#db.collection('reports').findOne({ $or: [{ id: v.foundId }, { _id: v.foundId }] });
      if (!lost || !found) continue;
      const history = (v.history || []).map(({ status, at }) => ({ status, at }));
      const common = {
        id: v.id, status: v.status, response: v.response || null,
        requestedAt: v.requestedAt, respondedAt: v.respondedAt || null, reviewedAt: v.reviewedAt || null, history,
      };
      if (actor.role === 'admin') {
        const owner = await this.#db.collection('users').findOne({ $or: [{ id: v.ownerId }, { _id: v.ownerId }] });
        const claim = await this.#db.collection('claims').findOne({ lostId: v.lostId, foundId: v.foundId });
        results.push({
          ...common,
          lost: reportConversationSummary(lost),
          found: reportConversationSummary(found),
          owner: owner ? { id: owner.id, name: owner.name } : null,
          claim: claim ? claimSummary(claim) : null,
        });
      } else {
        results.push({
          ...common,
          lost: reportConversationSummary(lost),
          found: foundMatchSummary(found),
          owner: { id: actor.id },
        });
      }
    }
    return results;
  }

  async createMatchVerification(actor, { lostId, foundId, reRequest = false }) {
    if (!ensureAdmin(actor)) return { kind: 'forbidden' };
    return this.#withTransaction(async (session) => {
      const lost = await this.#db.collection('reports').findOne({ $or: [{ id: lostId }, { _id: lostId }], type: 'lost' }, { session });
      const found = await this.#db.collection('reports').findOne({ $or: [{ id: foundId }, { _id: foundId }], type: 'found' }, { session });
      const owner = lost ? await this.#db.collection('users').findOne({ $or: [{ id: lost.ownerId }, { _id: lost.ownerId }], role: 'user' }, { session }) : null;
      if (!lost || !found || !owner) return { kind: 'not_found' };
      if (!isPossibleMatchPair(lost, found)) return { kind: 'ineligible' };

      const prior = await this.#db.collection('matchVerifications').find({ lostId: lost.id, foundId: found.id, ownerId: owner.id }, { session }).toArray();
      if (prior.some((p) => p.status === 'Pending customer confirmation')) return { kind: 'duplicate' };
      if (prior.length > 0 && reRequest !== true) return { kind: 're_request_required' };

      const timestamp = now();
      const id = crypto.randomUUID();
      const verification = {
        _id: id, id, lostId: lost.id, foundId: found.id, ownerId: owner.id, requestedBy: actor.id,
        requestedAt: timestamp, status: 'Pending customer confirmation', response: null,
        respondedAt: null, reviewedBy: null, reviewedAt: null,
        history: [{ status: 'Pending customer confirmation', at: timestamp }],
      };
      await this.#db.collection('matchVerifications').insertOne(verification, { session });
      await this.#pushNotification(owner.id, {
        title: 'Please review a possible match',
        body: `An administrator asked you to review a possible match for report ${lost.ref}.`,
        date: timestamp,
        target: { type: 'match_verification', verificationId: verification.id, reportId: lost.id },
      }, session);
      await this.#audit({ actor: actor.id, action: prior.length ? 'match.confirmation_rerequested' : 'match.confirmation_requested', record: verification.id, date: timestamp, visibility: 'admin_only' }, session);

      const claim = await this.#db.collection('claims').findOne({ lostId: lost.id, foundId: found.id }, { session });
      return {
        kind: 'created',
        verification: {
          id: verification.id, status: verification.status, response: null, requestedAt: verification.requestedAt,
          respondedAt: null, reviewedAt: null, history: verification.history,
          lost: reportConversationSummary(lost), found: reportConversationSummary(found),
          owner: { id: owner.id, name: owner.name }, claim: claim ? claimSummary(claim) : null,
        },
      };
    });
  }

  async respondMatchVerification(actor, verificationId, response) {
    if (actor?.role !== 'user') return { kind: 'not_found' };
    if (!MATCH_RESPONSES.has(response)) return { kind: 'invalid_response' };

    return this.#withTransaction(async (session) => {
      const verification = await this.#db.collection('matchVerifications').findOne({ $or: [{ id: verificationId }, { _id: verificationId }], ownerId: actor.id }, { session });
      if (!verification) return { kind: 'not_found' };
      if (verification.status !== 'Pending customer confirmation') return { kind: 'invalid_transition' };
      const lost = await this.#db.collection('reports').findOne({ $or: [{ id: verification.lostId }, { _id: verification.lostId }] }, { session });
      const found = await this.#db.collection('reports').findOne({ $or: [{ id: verification.foundId }, { _id: verification.foundId }] }, { session });
      if (!lost || !found || !isPossibleMatchPair(lost, found)) return { kind: 'ineligible' };

      const admins = await this.#db.collection('users').find({ role: 'admin' }, { session }).toArray();
      if (admins.length === 0) return { kind: 'admin_unavailable' };

      const timestamp = now();
      const status = MATCH_RESPONSE_STATUSES[response];
      const history = [...(verification.history || []), { status, at: timestamp }];
      await this.#db.collection('matchVerifications').updateOne(
        { _id: verification._id },
        { $set: { response, status, respondedAt: timestamp, history } },
        { session }
      );
      for (const admin of admins) {
        await this.#pushNotification(admin.id, {
          title: 'Customer match response received',
          body: `A customer responded to a possible-match request for report ${lost.ref}.`,
          date: timestamp,
          target: { type: 'match_verification', verificationId: verification.id, reportId: lost.id },
        }, session);
      }
      await this.#audit({ actor: actor.id, action: 'match.confirmation_responded', record: verification.id, date: timestamp, visibility: 'admin_only' }, session);

      return {
        kind: 'updated',
        verification: {
          id: verification.id, status, response, requestedAt: verification.requestedAt,
          respondedAt: timestamp, reviewedAt: verification.reviewedAt || null, history,
          lost: reportConversationSummary(lost), found: foundMatchSummary(found), owner: { id: actor.id },
        },
      };
    });
  }

  async reviewMatchVerification(actor, verificationId) {
    if (!ensureAdmin(actor)) return { kind: 'not_found' };
    return this.#withTransaction(async (session) => {
      const verification = await this.#db.collection('matchVerifications').findOne({ $or: [{ id: verificationId }, { _id: verificationId }] }, { session });
      if (!verification) return { kind: 'not_found' };
      if (!['Confirmed by customer', 'Rejected by customer', 'Help requested by customer'].includes(verification.status)) return { kind: 'invalid_transition' };

      const timestamp = now();
      const status = 'Admin reviewed';
      const history = [...(verification.history || []), { status, at: timestamp }];
      await this.#db.collection('matchVerifications').updateOne(
        { _id: verification._id },
        { $set: { status, reviewedBy: actor.id, reviewedAt: timestamp, history } },
        { session }
      );
      await this.#audit({ actor: actor.id, action: 'match.confirmation_reviewed', record: verification.id, date: timestamp, visibility: 'admin_only' }, session);
      const lost = await this.#db.collection('reports').findOne({ $or: [{ id: verification.lostId }, { _id: verification.lostId }] }, { session });
      const found = await this.#db.collection('reports').findOne({ $or: [{ id: verification.foundId }, { _id: verification.foundId }] }, { session });
      const owner = await this.#db.collection('users').findOne({ $or: [{ id: verification.ownerId }, { _id: verification.ownerId }] }, { session });
      const claim = await this.#db.collection('claims').findOne({ lostId: verification.lostId, foundId: verification.foundId }, { session });

      return {
        kind: 'updated',
        verification: {
          id: verification.id, status, response: verification.response, requestedAt: verification.requestedAt,
          respondedAt: verification.respondedAt, reviewedAt: timestamp, history,
          lost: lost ? reportConversationSummary(lost) : null,
          found: found ? reportConversationSummary(found) : null,
          owner: owner ? { id: owner.id, name: owner.name } : null,
          claim: claim ? claimSummary(claim) : null,
        },
      };
    });
  }

  async getOrganizationOverview(actor) {
    if (!['staff', 'admin'].includes(actor?.role)) return null;
    const reports = await this.#db.collection('reports').find(actor.role === 'staff' ? { orgId: actor.orgId } : {}).toArray();
    const reportIds = new Set(reports.map((r) => r.id));
    const claims = await this.#db.collection('claims').find({}).toArray();
    const orgClaims = claims.filter((c) => reportIds.has(c.foundId));
    const audits = await this.#db.collection('audits').find(
      actor.role === 'staff' ? { visibility: 'organization' } : {}
    ).sort({ date: -1 }).limit(100).toArray();

    return {
      reports: reports.map(cleanDoc),
      claims: orgClaims.map(claimSummary),
      audits: audits.map((a) => auditSummary(cleanDoc(a))),
    };
  }

  async getAdminClaimPrivateNote(actor, claimId) {
    if (!ensureAdmin(actor)) return null;
    return this.#withTransaction(async (session) => {
      const claim = await this.#db.collection('claims').findOne({ $or: [{ id: claimId }, { _id: claimId }] }, { session });
      if (!claim) return null;
      await this.#audit({ actor: actor.id, action: 'claim.private_note_viewed', record: claim.id, visibility: 'admin_only' }, session);
      return { id: claim.id, note: typeof claim.note === 'string' ? claim.note : '' };
    });
  }

  async reviewClaim(actor, claimId, { status, verification } = {}) {
    return this.#withTransaction(async (session) => {
      if (!['staff', 'admin'].includes(actor?.role)) return { kind: 'not_found' };
      const claim = await this.#db.collection('claims').findOne({ $or: [{ id: claimId }, { _id: claimId }] }, { session });
      if (!claim) return { kind: 'not_found' };
      const found = await this.#db.collection('reports').findOne({ $or: [{ id: claim.foundId }, { _id: claim.foundId }] }, { session });
      if (!found || (actor.role === 'staff' && found.orgId !== actor.orgId)) return { kind: 'not_found' };
      if (!canTransitionClaim(claim.status, status)) return { kind: 'invalid_transition' };

      const reviewedEvidence = normalizeOwnershipVerification(verification);
      if (!reviewedEvidence) return { kind: 'invalid_verification' };
      if (status === 'Approved for Collection' && !hasSufficientOwnershipVerification(reviewedEvidence)) {
        return { kind: 'insufficient_verification' };
      }

      const reviewedAt = now();
      const ownershipVerification = { ...reviewedEvidence, reviewerId: actor.id, recordedAt: reviewedAt };
      await this.#db.collection('claims').updateOne(
        { _id: claim._id },
        { $set: { status, reviewerId: actor.id, reviewedAt, ownershipVerification } },
        { session }
      );
      const lostStatus = status === 'Additional Evidence Requested' ? 'Verification Required' : status === 'Approved for Collection' ? 'Approved for Collection' : status === 'Rejected' ? 'Rejected' : 'Disputed';
      await this.#db.collection('reports').updateOne(
        { $or: [{ id: claim.lostId }, { _id: claim.lostId }] },
        { $set: { status: lostStatus } },
        { session }
      );
      const notification = claimReviewNotification(status);
      if (notification && claim.userId) {
        await this.#pushNotification(claim.userId, { ...notification, date: reviewedAt }, session);
      }
      await this.#audit({ actor: actor.id, action: 'claim.reviewed', record: claim.id, status, reviewMethod: 'structured_ownership_checklist', date: reviewedAt, visibility: 'organization' }, session);
      return { kind: 'updated', claim: claimSummary({ ...claim, status, reviewerId: actor.id, reviewedAt, ownershipVerification }) };
    });
  }

  async createHandover(actor, reportId, values) {
    if (!['staff', 'admin'].includes(actor?.role)) return null;
    return this.#withTransaction(async (session) => {
      const report = await this.#reportForActor(actor, reportId);
      if (!report) return null;
      const id = crypto.randomUUID();
      const handover = { _id: id, id, reportId: report.id, ...values, staffId: actor.id, date: values.date || now() };
      await this.#db.collection('handover').insertOne(handover, { session });
      await this.#db.collection('reports').updateOne(
        { $or: [{ id: report.id }, { _id: report.id }] },
        { $set: { custody: `Deposited with ${handover.authority}` } },
        { session }
      );
      await this.#audit({ actor: actor.id, action: 'authority.deposit', record: report.id, date: handover.date, visibility: 'organization' }, session);
      return cleanDoc(handover);
    });
  }

  async issuePasswordReset(actor, userId, { hash, expiresAt }) {
    if (!ensureAdmin(actor)) return null;
    return this.#withTransaction(async (session) => {
      const user = await this.#db.collection('users').findOne({ $or: [{ id: userId }, { _id: userId }] }, { session });
      if (!user) return null;
      const timestamp = Date.now();
      await this.#db.collection('passwordResets').deleteMany({ userId: user.id }, { session });
      await this.#db.collection('passwordResets').insertOne({
        _id: hash, hash, userId: user.id, createdBy: actor.id, createdAt: new Date(timestamp).toISOString(), expiresAt,
      }, { session });
      await this.#audit({ actor: actor.id, action: 'account.password_reset_initiated', record: user.id, date: new Date(timestamp).toISOString() }, session);
      return true;
    });
  }

  async getAdminOverview(actor) {
    if (!ensureAdmin(actor)) return null;
    const users = (await this.#db.collection('users').find({}).toArray()).map(publicUser);
    const organizations = (await this.#db.collection('organizations').find({}).toArray()).map(cleanDoc);
    const reports = await this.#db.collection('reports').find({}).toArray();
    const assets = await this.#db.collection('assets').find({}).toArray();
    const claims = await this.#db.collection('claims').find({}).toArray();
    const audits = await this.#db.collection('audits').find({}).sort({ date: -1 }).limit(100).toArray();
    const handover = (await this.#db.collection('handover').find({}).toArray()).map(cleanDoc);

    const userMap = new Map(users.map((u) => [u.id, u]));
    const reportsSummary = reports.map((r) => ({
      ...adminReportSummary(r),
      contactable: userMap.get(r.ownerId)?.role === 'user',
    }));

    const assetsSummary = assets.map((a) => {
      const owner = userMap.get(a.ownerId);
      const linked = reports.filter((r) => r.assetId === a.id).map((r) => ({ id: r.id, ref: r.ref, type: r.type, status: r.status }));
      return {
        ...assetSummary(a),
        owner: owner ? { id: owner.id, name: owner.name } : null,
        archived: Boolean(a.archivedAt),
        archivedAt: a.archivedAt || null,
        linkedReports: linked,
      };
    });

    const reportMap = new Map(reports.map((r) => [r.id, r]));
    const claimsSummary = claims.map((c) => {
      const lost = reportMap.get(c.lostId);
      const found = reportMap.get(c.foundId);
      const claimant = userMap.get(c.userId);
      return {
        ...claimSummary(c),
        lost: lost ? { id: lost.id, ref: lost.ref, item: lost.item, status: lost.status } : null,
        found: found ? { id: found.id, ref: found.ref, item: found.item, status: found.status } : null,
        claimant: claimant ? { id: claimant.id, name: claimant.name, email: claimant.email } : null,
      };
    });

    return {
      users,
      organizations,
      reports: reportsSummary,
      assets: assetsSummary,
      claims: claimsSummary,
      audits: audits.map((a) => auditSummary(cleanDoc(a), { includeActor: true })),
      handover,
      analytics: {
        lost: reports.filter((r) => r.type === 'lost').length,
        found: reports.filter((r) => r.type === 'found').length,
        recovered: reports.filter((r) => r.status === 'Recovered').length,
        pendingClaims: claims.filter((c) => CLAIM_ACTIVE.has(c.status) && c.status === 'Pending human review').length,
      },
    };
  }

  async updateAdminUser(actor, userId, { role, orgId }) {
    if (!ensureAdmin(actor)) return { kind: 'not_found' };
    return this.#withTransaction(async (session) => {
      const user = await this.#db.collection('users').findOne({ $or: [{ id: userId }, { _id: userId }] }, { session });
      if (!user) return { kind: 'not_found' };
      if (user.id === actor.id && role !== 'admin') return { kind: 'self_demotion' };
      if (user.role === 'admin' && role !== 'admin') {
        const adminCount = await this.#db.collection('users').countDocuments({ role: 'admin' }, { session });
        if (adminCount <= 1) return { kind: 'last_admin' };
      }
      if (role === 'staff') {
        const org = await this.#db.collection('organizations').findOne({ $or: [{ id: orgId }, { _id: orgId }] }, { session });
        if (!org) return { kind: 'invalid_organization' };
      }
      const from = user.role;
      const nextOrgId = role === 'staff' ? orgId : null;
      await this.#db.collection('users').updateOne(
        { _id: user._id },
        { $set: { role, orgId: nextOrgId } },
        { session }
      );
      await this.#audit({ actor: actor.id, action: 'user.role_changed', record: user.id, from, to: role }, session);
      return { kind: 'updated', user: publicUser({ ...user, role, orgId: nextOrgId }) };
    });
  }

  async createOrganization(actor, values) {
    if (!ensureAdmin(actor)) return null;
    const id = crypto.randomUUID();
    const org = { _id: id, id, ...values, createdAt: now() };
    await this.#db.collection('organizations').insertOne(org);
    await this.#audit({ actor: actor.id, action: 'organization.created', record: org.id, date: org.createdAt });
    return cleanDoc(org);
  }

  async updateOrganization(actor, organizationId, values) {
    if (!ensureAdmin(actor)) return null;
    const result = await this.#db.collection('organizations').findOneAndUpdate(
      { $or: [{ id: organizationId }, { _id: organizationId }] },
      { $set: values },
      { returnDocument: 'after' }
    );
    if (!result) return null;
    await this.#audit({ actor: actor.id, action: 'organization.updated', record: organizationId });
    return cleanDoc(result);
  }

  async saveUpload(filename, { data, mimetype }) {
    if (!filename || !data) return;
    await this.#db.collection('uploads').updateOne(
      { _id: filename },
      { $set: { _id: filename, filename, data: Buffer.from(data), mimetype, createdAt: new Date() } },
      { upsert: true }
    );
  }

  async getUpload(filename) {
    if (!filename) return null;
    return this.#db.collection('uploads').findOne({ _id: filename });
  }

  async saveMessageUpload(filename, { data, mimetype }) {
    if (!filename || !data) return;
    await this.#db.collection('message_uploads').updateOne(
      { _id: filename },
      { $set: { _id: filename, filename, data: Buffer.from(data), mimetype, createdAt: new Date() } },
      { upsert: true }
    );
  }

  async getMessageUpload(filename) {
    if (!filename) return null;
    return this.#db.collection('message_uploads').findOne({ _id: filename });
  }

  async saveAssetUpload(filename, { data, mimetype }) {
    if (!filename || !data) return;
    await this.#db.collection('asset_uploads').updateOne(
      { _id: filename },
      { $set: { _id: filename, filename, data: Buffer.from(data), mimetype, createdAt: new Date() } },
      { upsert: true }
    );
  }

  async getAssetUpload(filename) {
    if (!filename) return null;
    return this.#db.collection('asset_uploads').findOne({ _id: filename });
  }
}

export async function createMongoApplicationRepository({ connectionString, dbName = 'owntrace', pool = {} }) {
  if (!connectionString) throw new Error('A MongoDB connection string is required.');
  const client = new MongoClient(connectionString, {
    maxPoolSize: pool.max ?? 10,
    minPoolSize: pool.min ?? 1,
    serverSelectionTimeoutMS: 10000,
  });
  await client.connect();
  const db = client.db(dbName);
  const repository = new MongoApplicationRepository({ client, db });
  return assertApplicationRepository(repository);
}
