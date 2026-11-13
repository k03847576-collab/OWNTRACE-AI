import './env.js';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import bcrypt from 'bcryptjs';
import multer from 'multer';
import { z } from 'zod';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { OAuth2Client } from 'google-auth-library';
import { projectRoot } from './env.js';
import { resolvePersistenceConfig } from './config/persistence.js';
import { createJsonApplicationRepository } from './data/json-application-repository.js';
import { createPostgresRepository } from './data/postgres-repository.js';
import { createMongoApplicationRepository } from './data/mongodb-repository.js';
import { findVerifiedUserFromToken, signUserToken } from './services/auth-tokens.js';
import { buildMatches, enhanceMatchesWithAI } from './services/matcher.js';
import { clearVisionMatchCache } from './services/vision-matcher.js';
import { OWNERSHIP_REVIEW_STATUSES } from '../shared/ownership-verification.js';
import { getAppDateString, getAppMinLostDateString } from '../shared/item-categories.js';
import { validateImageWithAI, validatePhotoCategory, VALIDATION_MESSAGES } from './services/vision-validator.js';
import {
  validateLocationWithGeocoding,
  searchLocationSuggestions,
  LOCATION_VALIDATION_MESSAGES,
  LOCATION_ERROR_CODES,
} from './services/location-validator.js';

const app = express();
app.set('trust proxy', 1);
const port = process.env.PORT || 4000;
const demo = process.env.DEMO_MODE !== 'false';
const persistence = resolvePersistenceConfig(process.env);
const jwtSecret = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');
const dataFile = path.resolve(projectRoot, process.env.DATA_FILE || './data/db.json');
const uploadsDir = path.resolve(projectRoot, process.env.UPLOADS_DIR || './uploads');
const messageUploadsDir = path.resolve(projectRoot, process.env.MESSAGE_UPLOADS_DIR || './private-message-uploads');
const assetUploadsDir = path.resolve(projectRoot, process.env.ASSET_UPLOADS_DIR || './private-asset-uploads');
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

// PostgreSQL implementation work remains local-only. Do not allow a supplied
// connection string to create a pool until a separately approved staging test.
if (persistence.mode === 'postgres') {
  throw new Error('PERSISTENCE_MODE=postgres is disabled pending an explicitly approved staging connection test. JSON remains the active persistence mode.');
}

const seed = {
  users: [
    { id: 'demo-user', name: 'Alex Morgan', email: 'demo@owntrace.local', password: bcrypt.hashSync('demo1234', 10), role: 'user', orgId: null },
    { id: 'demo-staff', name: 'Campus Security', email: 'staff@owntrace.local', password: bcrypt.hashSync('demo1234', 10), role: 'staff', orgId: 'org-campus' },
  ],
  organizations: [{ id: 'org-campus', name: 'Northstar College', type: 'College' }],
  assets: [],
  reports: [
    { id: 'r1', ref: 'OT-26-1042', type: 'found', item: 'Black backpack', category: 'Bags', color: 'Black', description: 'Black canvas backpack with a small white mountain sticker on the front pocket.', location: 'Northstar College · Library', date: '2026-10-17', status: 'Under Review', custody: 'With campus security', image: '', ownerId: 'demo-staff', orgId: 'org-campus', demo: true },
    { id: 'r2', ref: 'OT-26-1038', type: 'lost', item: 'Canvas backpack', category: 'Bags', color: 'Black', description: 'My black backpack has a white mountain sticker near the front pocket. Lost after studying.', location: 'Northstar College · Library', date: '2026-10-17', status: 'Potential Match', custody: 'Owner report', image: '', ownerId: 'demo-user', orgId: 'org-campus', demo: true },
    { id: 'r3', ref: 'OT-26-1031', type: 'found', item: 'Silver laptop', category: 'Electronics', color: 'Silver', description: 'Silver laptop with a small scratch on the left corner. Turned in at reception.', location: 'Northstar College · Student Centre', date: '2026-10-16', status: 'Submitted', custody: 'With campus security', image: '', ownerId: 'demo-staff', orgId: 'org-campus', demo: true },
    { id: 'r4', ref: 'OT-26-1026', type: 'found', item: 'Blue wallet', category: 'Wallets', color: 'Blue', description: 'Compact navy blue wallet found beside the east entrance. Brand and contents withheld.', location: 'Northstar College · East entrance', date: '2026-10-15', status: 'Under Review', custody: 'With campus security', image: '', ownerId: 'demo-staff', orgId: 'org-campus', demo: true },
    { id: 'r5', ref: 'OT-26-1022', type: 'lost', item: 'Mobile phone', category: 'Electronics', color: 'Black', description: 'Black smartphone, last used in the campus library. Private identifiers withheld.', location: 'Northstar College · Library', date: '2026-10-14', status: 'Submitted', custody: 'Owner report', image: '', ownerId: 'demo-user', orgId: 'org-campus', demo: true },
  ],
  claims: [],
  notifications: [{ id: 'n1', userId: 'demo-user', title: 'A possible match was found', body: 'Your backpack report may match an item reported at the library.', read: false, date: '2026-10-17' }],
  audits: [],
  handover: [],
};

const repository = persistence.mode === 'mongodb'
  ? await createMongoApplicationRepository({
      connectionString: persistence.connectionString,
      dbName: persistence.dbName,
      pool: persistence.pool,
    })
  : createJsonApplicationRepository({ dataFile, seed });

const asyncRoute = (handler) => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
const hashSecret = (value) => crypto.createHash('sha256').update(value).digest('hex');
const id = () => crypto.randomUUID();

const publicUser = (user) => ({ id: user.id, name: user.name, email: user.email, role: user.role, orgId: user.orgId, googleLinked: Boolean(user.googleSub) });
const clean = (report) => {
  const { ownerId, ownerDatabaseId, databaseId, organizationId, privateIdentifierHash, moderation, ...safe } = report;
  return safe;
};
const publicReport = (report) => ({ ...clean(report), description: report.type === 'found' ? 'Additional identifying details are reserved for ownership verification.' : report.description });
const signUser = (user) => signUserToken(user, jwtSecret);

const auth = asyncRoute(async (req, res, next) => {
  const authorization = req.headers.authorization || '';
  req.user = await findVerifiedUserFromToken(authorization.replace(/^Bearer /, ''), repository, jwtSecret);
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  return next();
});
const role = (...roles) => (req, res, next) => roles.includes(req.user.role)
  ? next()
  : res.status(403).json({ error: 'You do not have permission to do that.' });

app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  contentSecurityPolicy: { directives: { imgSrc: ["'self'", 'data:', 'blob:'] } },
}));
app.use(cors());
app.use(express.json({ limit: '1mb' }));
function detectImageMime(filePath) {
  try {
    const fd = fs.openSync(filePath, 'r');
    const buffer = Buffer.alloc(12);
    fs.readSync(fd, buffer, 0, 12, 0);
    fs.closeSync(fd);
    if (buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
    if (buffer[0] === 0xff && buffer[1] === 0xd8) return 'image/jpeg';
    if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  } catch {}
  return null;
}

if (persistence.mode === 'json' || persistence.mode === 'mongodb') {
  fs.mkdirSync(uploadsDir, { recursive: true });
  fs.mkdirSync(messageUploadsDir, { recursive: true });
  fs.mkdirSync(assetUploadsDir, { recursive: true });
  if (persistence.mode === 'mongodb' && repository.saveUpload) {
    try {
      if (fs.existsSync(uploadsDir)) {
        for (const f of fs.readdirSync(uploadsDir)) {
          const full = path.join(uploadsDir, f);
          if (fs.statSync(full).isFile()) {
            const ext = path.extname(f).toLowerCase();
            const mimeMap = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };
            repository.saveUpload(f, {
              data: fs.readFileSync(full),
              mimetype: mimeMap[ext] || 'image/jpeg',
            }).catch(() => {});
          }
        }
      }
    } catch {}
  }
  app.get('/uploads/*', asyncRoute(async (req, res) => {
    const rawPath = req.params[0] || '';
    const safeFilename = path.basename(rawPath);
    const filePath = path.resolve(uploadsDir, safeFilename);
    const mimeMap = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };
    if (!rawPath.includes('..') && path.dirname(filePath) === uploadsDir && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      const ext = path.extname(safeFilename).toLowerCase();
      const mimeType = mimeMap[ext] || detectImageMime(filePath) || 'image/jpeg';
      res.setHeader('Content-Type', mimeType);
      res.setHeader('Content-Disposition', 'inline');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      return res.sendFile(filePath);
    }
    if (persistence.mode === 'mongodb' && repository.getUpload) {
      try {
        const uploadDoc = await repository.getUpload(safeFilename);
        if (uploadDoc && uploadDoc.data) {
          try { fs.writeFileSync(filePath, uploadDoc.data); } catch {}
          res.setHeader('Content-Type', uploadDoc.mimetype || 'image/jpeg');
          res.setHeader('Content-Disposition', 'inline');
          res.setHeader('Cache-Control', 'public, max-age=86400');
          const buffer = Buffer.isBuffer(uploadDoc.data) ? uploadDoc.data : Buffer.from(uploadDoc.data.buffer || uploadDoc.data);
          return res.send(buffer);
        }
      } catch (err) {
        console.error('Failed to retrieve upload from MongoDB:', err);
      }
    }
    return res.status(404).json({ error: 'Image not found.' });
  }));
  app.use('/uploads', express.static(uploadsDir));
}

async function getImageBufferForReport(imagePath) {
  if (!imagePath || typeof imagePath !== 'string') return null;
  const safeFilename = path.basename(imagePath);
  const filePath = path.resolve(uploadsDir, safeFilename);
  const mimeMap = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };
  const ext = path.extname(safeFilename).toLowerCase();

  if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    try {
      const buffer = fs.readFileSync(filePath);
      const mimetype = mimeMap[ext] || detectImageMime(filePath) || 'image/jpeg';
      return { buffer, mimetype };
    } catch {}
  }

  if (persistence.mode === 'mongodb' && repository.getUpload) {
    try {
      const uploadDoc = await repository.getUpload(safeFilename);
      if (uploadDoc && uploadDoc.data) {
        const buffer = Buffer.isBuffer(uploadDoc.data) ? uploadDoc.data : Buffer.from(uploadDoc.data.buffer || uploadDoc.data);
        const mimetype = uploadDoc.mimetype || mimeMap[ext] || 'image/jpeg';
        return { buffer, mimetype };
      }
    } catch {}
  }
  return null;
}

app.get('/api/health', (_, res) => res.json({ ok: true, mode: demo ? 'demo' : 'configured', persistence: persistence.mode, matcher: 'heuristic' }));

const passwordPolicy = z.string().min(14).max(100)
  .refine((value) => Buffer.byteLength(value, 'utf8') <= 72, 'Password is too long.')
  .refine((value) => /[a-z]/.test(value) && /[A-Z]/.test(value) && /[0-9]/.test(value) && /[^A-Za-z0-9]/.test(value), 'Use lowercase, uppercase, a number, and a symbol.');

const googleConfig = () => {
  const clientId = String(process.env.GOOGLE_CLIENT_ID || '').trim();
  const clientSecret = String(process.env.GOOGLE_CLIENT_SECRET || '').trim();
  const redirectUri = String(process.env.GOOGLE_REDIRECT_URI || '').trim();
  const appBaseUrl = String(process.env.APP_BASE_URL || '').trim();
  const variables = { GOOGLE_CLIENT_ID: Boolean(clientId), GOOGLE_CLIENT_SECRET: Boolean(clientSecret), GOOGLE_REDIRECT_URI: Boolean(redirectUri), APP_BASE_URL: Boolean(appBaseUrl) };
  return { clientId, clientSecret, redirectUri, appBaseUrl, variables, enabled: Object.values(variables).every(Boolean) };
};
const oauthCookieName = 'ot_google_oauth';
const clearOAuthCookie = (res) => res.cookie(oauthCookieName, '', { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/api/auth/google', maxAge: 0 });

function startGoogleOAuth(req, res, flow = 'signin', user = null) {
  const config = googleConfig();
  if (!config.enabled) return res.status(503).json({ error: 'Google sign-in is not configured. Set the Google OAuth environment variables first.' });
  const state = crypto.randomBytes(24).toString('base64url');
  const nonce = crypto.randomBytes(24).toString('base64url');
  const rawReturn = String(req.query.returnTo || '/dashboard');
  const returnTo = rawReturn.startsWith('/') && !rawReturn.startsWith('//') && !rawReturn.startsWith('/\\') ? rawReturn : '/dashboard';
  const statePayload = Buffer.from(JSON.stringify({ state, nonce, createdAt: Date.now(), flow, userId: user?.id || null, tokenVersion: user?.tokenVersion ?? null, returnTo })).toString('base64url');
  const signature = crypto.createHmac('sha256', jwtSecret).update(statePayload).digest('base64url');
  res.cookie(oauthCookieName, `${statePayload}.${signature}`, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/api/auth/google', maxAge: 10 * 60 * 1000 });
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.searchParams.set('client_id', config.clientId);
  url.searchParams.set('redirect_uri', config.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', 'openid email profile');
  url.searchParams.set('state', state);
  url.searchParams.set('nonce', nonce);
  url.searchParams.set('prompt', 'select_account');
  return res.redirect(url.toString());
}

app.get('/api/auth/google/config', (_, res) => {
  const { enabled, variables } = googleConfig();
  res.json({ enabled, variables });
});
app.get('/api/auth/google/start', (req, res) => startGoogleOAuth(req, res));
app.get('/api/auth/google/link/start', auth, (req, res) => startGoogleOAuth(req, res, 'link', req.user));

app.get('/api/auth/google/callback', rateLimit({ windowMs: 900000, max: 30 }), asyncRoute(async (req, res) => {
  const config = googleConfig();
  const appUrl = config.appBaseUrl || 'http://localhost:5173';
  const fail = (code) => res.redirect(`${appUrl.replace(/\/$/, '')}/auth/google/callback?error=${encodeURIComponent(code)}`);
  const cookie = String(req.headers.cookie || '').split(';').map((value) => value.trim()).find((value) => value.startsWith(`${oauthCookieName}=`))?.slice(oauthCookieName.length + 1);
  clearOAuthCookie(res);
  if (!config.enabled || req.query.error || !req.query.code || !req.query.state || !cookie) return fail('google_signin_failed');
  try {
    const [payload, signature] = decodeURIComponent(cookie).split('.');
    const expected = crypto.createHmac('sha256', jwtSecret).update(payload).digest();
    const actual = Buffer.from(signature, 'base64url');
    if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return fail('google_signin_failed');
    const flow = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (flow.state !== req.query.state || Date.now() - flow.createdAt > 10 * 60 * 1000 || flow.createdAt > Date.now() + 30000) return fail('google_signin_failed');
    const tokenResponse = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ code: String(req.query.code), client_id: config.clientId, client_secret: config.clientSecret, redirect_uri: config.redirectUri, grant_type: 'authorization_code' }) });
    if (!tokenResponse.ok) return fail('google_signin_failed');
    const tokens = await tokenResponse.json();
    if (!tokens.id_token) return fail('google_signin_failed');
    const ticket = await new OAuth2Client(config.clientId).verifyIdToken({ idToken: tokens.id_token, audience: config.clientId });
    const profile = ticket.getPayload();
    if (!profile?.sub || profile.nonce !== flow.nonce || !profile.email || profile.email_verified !== true) return fail('google_signin_failed');
    let user;
    if (flow.flow === 'link') {
      user = await repository.getSessionUser(flow.userId, flow.tokenVersion);
      if (!user || user.email.toLowerCase() !== profile.email.toLowerCase() || await repository.findUserByGoogleSub(profile.sub)) return fail('google_link_failed');
    } else {
      user = await repository.findUserByGoogleSub(profile.sub);
      if (!user && await repository.findUserByEmail(profile.email)) return fail('google_account_link_required');
      if (!user) user = await repository.createGoogleUser({ name: String(profile.name || profile.email.split('@')[0] || 'Google user').slice(0, 80), email: profile.email, googleSub: profile.sub });
    }
    const code = crypto.randomBytes(32).toString('base64url');
    await repository.createOAuthExchange({ hash: hashSecret(code), userId: user.databaseId, flow: flow.flow === 'link' ? 'link' : 'signin', googleSub: profile.sub, expiresAt: Date.now() + 2 * 60 * 1000, returnTo: flow.returnTo || '/dashboard' });
    return res.redirect(`${appUrl.replace(/\/$/, '')}/auth/google/callback?code=${encodeURIComponent(code)}`);
  } catch (error) {
    console.error('Google OAuth callback failed:', error.message);
    return fail('google_signin_failed');
  }
}));

app.post('/api/auth/google/exchange', rateLimit({ windowMs: 900000, max: 30 }), asyncRoute(async (req, res) => {
  const code = String(req.body.code || '');
  if (code.length < 32 || code.length > 128) return res.status(400).json({ error: 'Invalid sign-in code.' });
  const rawToken = String(req.headers.authorization || '').replace(/^Bearer /, '');
  const current = rawToken ? await findVerifiedUserFromToken(rawToken, repository, jwtSecret) : null;
  const exchange = await repository.consumeOAuthExchange({ hash: hashSecret(code), expectedUserId: current?.databaseId || null });
  if (exchange?.requiresAuthentication) return res.status(401).json({ error: 'Sign in again to link Google to this account.' });
  if (!exchange) return res.status(400).json({ error: 'This sign-in code is invalid or already used.' });
  if (exchange.flow === 'link') {
    if (!current || current.databaseId !== exchange.user.databaseId) return res.status(401).json({ error: 'Sign in again to link Google to this account.' });
    try {
      const linked = await repository.linkGoogleAccount(current, { email: current.email, googleSub: exchange.googleSub });
      if (!linked) return res.status(409).json({ error: 'That Google account is linked to another user.' });
      return res.json({ linked: true, user: publicUser({ ...current, googleSub: exchange.googleSub }) });
    } catch (error) {
      if (error.code === 'duplicate_google_account') return res.status(409).json({ error: 'That Google account is linked to another user.' });
      throw error;
    }
  }
  return res.json({ token: signUser(exchange.user), user: publicUser(exchange.user), returnTo: exchange.returnTo });
}));

app.patch('/api/account/password', auth, rateLimit({ windowMs: 900000, max: 10 }), asyncRoute(async (req, res) => {
  const parsed = z.object({ currentPassword: z.string().min(1).max(100), newPassword: passwordPolicy }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'New passwords must be at least 14 characters and include lowercase, uppercase, a number, and a symbol.' });
  if (!req.user.password || !await bcrypt.compare(parsed.data.currentPassword, req.user.password)) return res.status(400).json({ error: 'Current password is incorrect. Google-only accounts should set a password using an administrator-issued reset code.' });
  const user = await repository.changePassword(req.user, await bcrypt.hash(parsed.data.newPassword, 12));
  if (!user) return res.status(401).json({ error: 'Please sign in.' });
  return res.set('Cache-Control', 'no-store').json({ token: signUser(user), user: publicUser(user) });
}));

app.post('/api/auth/password-reset', rateLimit({ windowMs: 900000, max: 10 }), asyncRoute(async (req, res) => {
  const parsed = z.object({ token: z.string().min(32).max(128), newPassword: passwordPolicy }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Enter a valid reset code and a password of at least 14 characters with lowercase, uppercase, a number, and a symbol.' });
  const consumed = await repository.consumePasswordReset({ tokenHash: hashSecret(parsed.data.token), passwordHash: await bcrypt.hash(parsed.data.newPassword, 12) });
  return consumed ? res.set('Cache-Control', 'no-store').json({ ok: true }) : res.status(400).json({ error: 'Reset code is invalid, expired, or already used.' });
}));

app.post('/api/auth/signup', rateLimit({ windowMs: 900000, max: 10 }), asyncRoute(async (req, res) => {
  const parsed = z.object({ name: z.string().min(2).max(80), email: z.string().email(), password: z.string().min(8).max(100) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Check your name, email, and password (8 characters minimum).' });
  try {
    const user = await repository.createSignup({ name: parsed.data.name, email: parsed.data.email, passwordHash: await bcrypt.hash(parsed.data.password, 12) });
    return res.status(201).json({ token: signUser(user), user: publicUser(user) });
  } catch (error) {
    if (error.code === 'duplicate_email') return res.status(409).json({ error: 'An account with that email already exists.' });
    throw error;
  }
}));

app.post('/api/auth/signin', rateLimit({ windowMs: 900000, max: 20 }), asyncRoute(async (req, res) => {
  const user = await repository.findUserByEmail(String(req.body.email || '').toLowerCase());
  if (!user || !user.password || !await bcrypt.compare(String(req.body.password || ''), user.password)) return res.status(401).json({ error: 'Email or password is incorrect.' });
  return res.json({ token: signUser(user), user: publicUser(user) });
}));
app.get('/api/auth/me', auth, (req, res) => res.json({ user: publicUser(req.user) }));

const reportSchema = z.object({ type: z.enum(['lost', 'found']), item: z.string().min(2).max(120), category: z.string().min(2).max(40), color: z.string().max(60).optional(), description: z.string().min(8).max(1500), location: z.string().min(2).max(180), date: z.string().min(8).max(30), custody: z.string().max(180).optional(), assetId: z.string().optional(), privateIdentifier: z.string().max(120).optional() });
const reportUpdateSchema = reportSchema.pick({ item: true, category: true, color: true, description: true, location: true, date: true, custody: true });
const messageSchema = z.object({ body: z.string().max(1500).optional() });
const matchVerificationSchema = z.object({ lostId: z.string().min(1).max(120), foundId: z.string().min(1).max(120), reRequest: z.boolean().optional().default(false) });
const matchResponseSchema = z.object({ response: z.enum(['yes', 'no', 'help']) });
const reportModerationSchema = z.object({ action: z.enum(['flag', 'clear']), reason: z.string().trim().min(8).max(1000) });
const assetArchiveSchema = z.object({ reason: z.string().trim().min(8).max(1000) });
const ownershipVerificationSchema = z.object({
  claimantDescriptionConfirmed: z.boolean(),
  itemDetailsConfirmed: z.boolean(),
  lossContextConfirmed: z.boolean(),
  proofReference: z.string().trim().max(240).optional().default(''),
  proofNotRequired: z.boolean().optional().default(false),
  reviewerNote: z.string().trim().min(8).max(1000),
}).strict();
const claimReviewSchema = z.object({
  status: z.enum(OWNERSHIP_REVIEW_STATUSES),
  verification: ownershipVerificationSchema,
}).strict();
const imageTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
const attachmentExtension = (contentType) => ({ 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' }[contentType] || '');
const upload = multer({
  storage: (persistence.mode === 'json' || persistence.mode === 'mongodb')
    ? multer.diskStorage({
        destination: uploadsDir,
        filename: (_req, file, callback) => callback(null, `${crypto.randomUUID()}${attachmentExtension(file.mimetype)}`),
      })
    : multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_BYTES, files: 5 },
  fileFilter: (_, file, callback) => callback(null, imageTypes.has(file.mimetype)),
});

function validateReportDate(type, dateStr, now = new Date()) {
  if (!dateStr || typeof dateStr !== 'string') return 'Please select a valid date.';
  const regex = /^\d{4}-\d{2}-\d{2}$/;
  if (!regex.test(dateStr)) return 'Date must be in YYYY-MM-DD format.';

  const [y, m, d] = dateStr.split('-').map(Number);
  const reportDate = new Date(Date.UTC(y, m - 1, d));
  if (isNaN(reportDate.getTime()) || reportDate.getUTCFullYear() !== y || reportDate.getUTCMonth() !== m - 1 || reportDate.getUTCDate() !== d) {
    return 'Please select a valid calendar date.';
  }

  const todayKolkata = getAppDateString(now);

  if (dateStr > todayKolkata) {
    return 'Report date cannot be in the future.';
  }

  if (type === 'lost') {
    const minLostKolkata = getAppMinLostDateString(now);
    if (dateStr < minLostKolkata) {
      return 'For lost items, please select a date from the previous 7 days up to today.';
    }
  }

  return null;
}
const messageAttachmentUpload = multer({
  storage: multer.diskStorage({
    destination: messageUploadsDir,
    filename: (_req, file, callback) => callback(null, `${crypto.randomUUID()}${attachmentExtension(file.mimetype)}`),
  }),
  limits: { fileSize: MAX_IMAGE_BYTES, files: 1 },
  fileFilter: (_req, file, callback) => {
    if (imageTypes.has(file.mimetype)) return callback(null, true);
    const error = new Error('Unsupported image type.');
    error.code = 'UNSUPPORTED_IMAGE_TYPE';
    return callback(error);
  },
});
const assetImageUpload = multer({
  storage: multer.diskStorage({
    destination: assetUploadsDir,
    filename: (_req, file, callback) => callback(null, `${crypto.randomUUID()}${attachmentExtension(file.mimetype)}`),
  }),
  limits: { fileSize: MAX_IMAGE_BYTES, files: 1 },
  fileFilter: (_req, file, callback) => {
    if (imageTypes.has(file.mimetype)) return callback(null, true);
    const error = new Error('Unsupported image type.');
    error.code = 'UNSUPPORTED_IMAGE_TYPE';
    return callback(error);
  },
});

const removeTemporaryUploads = (files) => {
  for (const file of files || []) {
    if (file.path) {
      try { fs.unlinkSync(file.path); } catch { /* best-effort cleanup */ }
    }
  }
};
const validateImageContent = (req, res, next) => {
  for (const file of req.files || []) {
    const bytes = file.buffer || fs.readFileSync(file.path);
    const png = bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    const jpeg = bytes[0] === 255 && bytes[1] === 216;
    const webp = bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
    if (!((file.mimetype === 'image/png' && png) || (file.mimetype === 'image/jpeg' && jpeg) || (file.mimetype === 'image/webp' && webp))) {
      removeTemporaryUploads(req.files);
      return res.status(400).json({ error: 'An uploaded file does not match its image type.' });
    }
  }
  if (persistence.mode === 'postgres' && (req.files || []).length) {
    removeTemporaryUploads(req.files);
    return res.status(503).json({ error: 'Private image storage must be configured before PostgreSQL mode accepts uploads.' });
  }
  return next();
};
const validateMessageAttachment = (req, res, next) => {
  const file = req.file;
  if (!file) return next();
  let bytes;
  try {
    bytes = fs.readFileSync(file.path);
  } catch {
    removeTemporaryUploads([file]);
    return res.set('Cache-Control', 'no-store').status(400).json({ error: 'The image upload could not be processed.' });
  }
  const png = bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const jpeg = bytes[0] === 255 && bytes[1] === 216;
  const webp = bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
  if (!((file.mimetype === 'image/png' && png) || (file.mimetype === 'image/jpeg' && jpeg) || (file.mimetype === 'image/webp' && webp))) {
    removeTemporaryUploads([file]);
    return res.set('Cache-Control', 'no-store').status(400).json({ error: 'The uploaded file does not match its image type.' });
  }
  req.messageAttachment = {
    id: crypto.randomUUID(),
    storageKey: file.filename,
    contentType: file.mimetype,
    size: file.size,
  };
  return next();
};
const validateAssetImage = (req, res, next) => {
  const file = req.file;
  if (!file) return next();
  let bytes;
  try {
    bytes = fs.readFileSync(file.path);
  } catch {
    removeTemporaryUploads([file]);
    return res.set('Cache-Control', 'no-store').status(400).json({ error: 'The image upload could not be processed.' });
  }
  const png = bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const jpeg = bytes[0] === 255 && bytes[1] === 216;
  const webp = bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
  if (!((file.mimetype === 'image/png' && png) || (file.mimetype === 'image/jpeg' && jpeg) || (file.mimetype === 'image/webp' && webp))) {
    removeTemporaryUploads([file]);
    return res.set('Cache-Control', 'no-store').status(400).json({ error: 'The uploaded file does not match its image type.' });
  }
  req.assetImage = {
    storageKey: file.filename,
    contentType: file.mimetype,
    size: file.size,
  };
  return next();
};

async function handleImageValidationRoute(req, res) {
  const category = req.body.category || 'Other';
  const item = req.body.item || '';
  const type = req.body.type || 'lost';
  const testScenario = req.body.testScenario || null;

  let buffer = null;
  let mimetype = null;
  if (req.file) {
    try {
      buffer = fs.readFileSync(req.file.path);
      mimetype = req.file.mimetype;
      fs.unlinkSync(req.file.path);
    } catch {}
  }

  const result = await validateImageWithAI({
    buffer,
    mimetype,
    category,
    type,
    item,
    testScenario,
  });

  const statusCode = result.status === 'ERROR' ? 503 : (result.valid ? 200 : 400);
  return res.status(statusCode).json(result);
}

app.post('/api/ai/validate-image', auth, upload.single('image'), asyncRoute(handleImageValidationRoute));
app.post('/api/ai/validate-photo', auth, upload.single('image'), asyncRoute(handleImageValidationRoute));
app.post('/api/location/validate', auth, rateLimit({ windowMs: 60000, max: 40 }), asyncRoute(async (req, res) => {
  const result = await validateLocationWithGeocoding(req.body?.location);
  const status = result.status === 'ERROR' ? 503 : (result.valid ? 200 : 400);
  return res.status(status).json(result);
}));
app.get('/api/location/search', auth, rateLimit({ windowMs: 60000, max: 40 }), asyncRoute(async (req, res) => {
  const suggestions = await searchLocationSuggestions(req.query?.q);
  return res.json({ suggestions });
}));
app.get('/api/reports', auth, asyncRoute(async (req, res) => {
  const reports = await repository.listReports(req.user, req.query.type);
  const visibleReports = reports.map((report) => {
    const visible = req.user.role === 'user' ? publicReport(report) : clean(report);
    // The client needs an action flag, not the report owner's identifier.
    return req.user.role === 'user' ? { ...visible, editable: report.ownerId === req.user.id } : visible;
  });
  return res.json({ reports: visibleReports });
}));
app.post('/api/reports', auth, upload.array('images', 5), validateImageContent, asyncRoute(async (req, res) => {
  const parsed = reportSchema.safeParse(req.body);
  if (!parsed.success) { removeTemporaryUploads(req.files); return res.status(400).json({ error: 'Please complete all required fields with valid values.' }); }
  const dateError = validateReportDate(parsed.data.type, parsed.data.date);
  if (dateError) {
    removeTemporaryUploads(req.files);
    return res.status(400).json({ error: dateError });
  }

  // Server-side Geocoding & Hierarchical Location Validation
  const locationValidation = await validateLocationWithGeocoding(parsed.data.location);
  if (locationValidation.status === 'ERROR') {
    removeTemporaryUploads(req.files);
    return res.status(503).json({
      error: locationValidation.message || LOCATION_VALIDATION_MESSAGES.SERVICE_UNAVAILABLE,
      locationValidation,
    });
  }
  if (!locationValidation.valid) {
    removeTemporaryUploads(req.files);
    return res.status(400).json({
      error: locationValidation.message || LOCATION_VALIDATION_MESSAGES.INVALID,
      locationValidation,
    });
  }

  // Server-side AI Vision Validation on uploaded images
  if (req.files && req.files.length > 0) {
    for (const file of req.files) {
      let buffer = null;
      try {
        buffer = fs.readFileSync(file.path);
      } catch (readErr) {
        removeTemporaryUploads(req.files);
        return res.status(500).json({ error: 'Failed to read uploaded image file.' });
      }

      const testScenario = req.body.testScenario || null;
      const validation = await validateImageWithAI({
        buffer,
        mimetype: file.mimetype,
        category: parsed.data.category,
        type: parsed.data.type,
        item: parsed.data.item,
        testScenario,
      });

      if (validation.status === 'ERROR') {
        removeTemporaryUploads(req.files);
        return res.status(503).json({
          error: validation.message || VALIDATION_MESSAGES.ERROR,
          validation: {
            status: 'ERROR',
            code: validation.code || 'PROVIDER_ERROR',
            selectedCategory: parsed.data.category,
            message: validation.message || VALIDATION_MESSAGES.ERROR,
            reason: validation.reason,
          },
        });
      }

      if (validation.status === 'UNCERTAIN') {
        removeTemporaryUploads(req.files);
        return res.status(400).json({
          error: validation.message || VALIDATION_MESSAGES.UNCERTAIN,
          validation: {
            status: 'UNCERTAIN',
            selectedCategory: parsed.data.category,
            detectedObject: validation.detectedObject || 'Unclear',
            message: validation.message || VALIDATION_MESSAGES.UNCERTAIN,
          },
        });
      }

      if (validation.status === 'INVALID' || !validation.valid) {
        removeTemporaryUploads(req.files);
        return res.status(400).json({
          error: validation.message || VALIDATION_MESSAGES.INVALID,
          validation: {
            status: 'INVALID',
            selectedCategory: parsed.data.category,
            detectedObject: validation.detectedObject || 'Incompatible item',
            message: validation.message || VALIDATION_MESSAGES.INVALID,
          },
        });
      }
    }
  }

  const images = (req.files || []).map((file) => `/uploads/${file.filename}`);
  if (persistence.mode === 'mongodb' && repository.saveUpload) {
    for (const file of (req.files || [])) {
      try {
        await repository.saveUpload(file.filename, {
          data: fs.readFileSync(file.path),
          mimetype: file.mimetype,
        });
      } catch (err) {
        console.error('Failed to persist upload to MongoDB:', err);
      }
    }
  }
  let report;
  try {
    report = await repository.createReport(req.user, { ...parsed.data, privateIdentifierHash: parsed.data.privateIdentifier ? hashSecret(parsed.data.privateIdentifier) : null, images });
  } catch (error) {
    removeTemporaryUploads(req.files);
    throw error;
  }
  if (!report) { removeTemporaryUploads(req.files); return res.status(404).json({ error: 'Asset not found.' }); }
  return res.status(201).json({ report: clean(report) });
}));
app.get('/api/reports/:id', auth, asyncRoute(async (req, res) => {
  const report = await repository.getReport(req.user, req.params.id);
  if (!report) return res.status(404).json({ error: 'Report not found.' });
  return res.json({ report: req.user.role === 'user' ? publicReport(report) : clean(report) });
}));
app.patch('/api/reports/:id', auth, role('user'), asyncRoute(async (req, res) => {
  const parsed = reportUpdateSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Please provide valid report details.' });
  if (parsed.data.date) {
    const existing = await repository.getReport(req.user, req.params.id);
    if (!existing) return res.status(404).json({ error: 'Report not found.' });
    const dateError = validateReportDate(existing.type, parsed.data.date);
    if (dateError) return res.status(400).json({ error: dateError });
  }
  if (parsed.data.location) {
    const locVal = await validateLocationWithGeocoding(parsed.data.location);
    if (locVal.status === 'ERROR') {
      return res.status(503).json({ error: locVal.message || LOCATION_VALIDATION_MESSAGES.SERVICE_UNAVAILABLE });
    }
    if (!locVal.valid) {
      return res.status(400).json({ error: locVal.message || LOCATION_VALIDATION_MESSAGES.INVALID, locationValidation: locVal });
    }
  }
  const result = await repository.updateOwnReport(req.user, req.params.id, parsed.data);
  if (result.kind === 'not_found') return res.status(404).json({ error: 'Report not found.' });
  if (result.kind === 'claim_workflow_active') return res.status(409).json({ error: 'This report cannot be edited while its ownership claim is active.' });
  if (result.kind === 'invalid_report_state') return res.status(409).json({ error: 'This report can no longer be edited in its current status.' });
  clearVisionMatchCache(req.params.id);
  return res.json({ report: { ...clean(result.report), editable: true } });
}));
app.patch('/api/reports/:id/status', auth, role('staff', 'admin'), asyncRoute(async (req, res) => {
  const result = await repository.updateReportStatus(req.user, req.params.id, req.body.status);
  if (result.kind === 'invalid_status') return res.status(400).json({ error: 'Invalid status.' });
  if (result.kind === 'not_found') return res.status(404).json({ error: 'Report not found.' });
  if (result.kind === 'invalid_transition') return res.status(409).json({ error: 'That report cannot transition to the requested status.' });
  if (result.kind === 'claim_workflow_active') return res.status(409).json({ error: 'Resolve the linked claim workflow before changing this report status.' });
  clearVisionMatchCache(req.params.id);
  return res.json({ report: clean(result.report) });
}));
app.patch('/api/admin/reports/:id/moderation', auth, role('admin'), asyncRoute(async (req, res) => {
  const parsed = reportModerationSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Choose a moderation action and enter a reason of at least 8 characters.' });
  const result = await repository.moderateReport(req.user, req.params.id, parsed.data);
  if (result.kind === 'not_found') return res.status(404).json({ error: 'Report not found.' });
  if (result.kind === 'not_flagged') return res.status(409).json({ error: 'This report is not currently flagged as suspicious.' });
  if (result.kind === 'invalid_action') return res.status(400).json({ error: 'Invalid moderation action.' });
  return res.set('Cache-Control', 'no-store').json({ report: result.report });
}));
app.get('/api/matches', auth, asyncRoute(async (req, res) => {
  const reports = await repository.listMatchReports(req.user);
  const baseMatches = buildMatches(reports, req.user, { clean, publicReport });
  const matches = await enhanceMatchesWithAI(baseMatches, {
    getImageBuffer: getImageBufferForReport,
    apiKey: process.env.GEMINI_API_KEY || process.env.AI_API_KEY,
  });
  return res.json({ matches });
}));
app.patch('/api/admin/matches/:id/status', auth, role('admin', 'staff'), asyncRoute(async (req, res) => {
  const { status } = req.body || {};
  if (!status) return res.status(400).json({ error: 'Status is required.' });
  const result = await repository.updateMatchStatus(req.user, req.params.id, status);
  if (result.kind === 'not_found') return res.status(404).json({ error: 'Match not found.' });
  if (result.kind === 'invalid_status') return res.status(400).json({ error: 'Invalid status.' });
  if (result.kind === 'invalid_transition') return res.status(409).json({ error: 'Cannot transition reports to requested status.' });
  return res.json({ success: true, status, reports: (result.reports || []).map(clean) });
}));
app.patch('/api/matches/:id/status', auth, role('admin', 'staff'), asyncRoute(async (req, res) => {
  const { status } = req.body || {};
  if (!status) return res.status(400).json({ error: 'Status is required.' });
  const result = await repository.updateMatchStatus(req.user, req.params.id, status);
  if (result.kind === 'not_found') return res.status(404).json({ error: 'Match not found.' });
  if (result.kind === 'invalid_status') return res.status(400).json({ error: 'Invalid status.' });
  if (result.kind === 'invalid_transition') return res.status(409).json({ error: 'Cannot transition reports to requested status.' });
  return res.json({ success: true, status, reports: (result.reports || []).map(clean) });
}));
app.post('/api/matches/:id/claim', auth, asyncRoute(async (req, res) => {
  const key = req.params.id;
  const reports = await repository.listMatchReports(req.user);
  const lost = reports.filter((report) => report.type === 'lost' && key.startsWith(`${report.id}-`)).sort((a, b) => b.id.length - a.id.length)[0];
  const foundId = lost ? key.slice(lost.id.length + 1) : '';
  const result = await repository.createClaim(req.user, { lostId: lost?.id, foundId, note: req.body.note });
  if (result.kind === 'not_found') return res.status(404).json({ error: 'Match not found.' });
  if (result.kind === 'duplicate') return res.status(409).json({ error: 'An active claim already exists for this match.' });
  if (result.kind === 'invalid_report_state') return res.status(409).json({ error: 'This report is no longer eligible for a new claim.' });
  return res.status(201).json({ claim: result.claim });
}));

app.get('/api/messages', auth, role('user'), asyncRoute(async (req, res) => (
  res.set('Cache-Control', 'no-store').json({ conversations: await repository.listCustomerConversations(req.user) })
)));
app.get('/api/admin/messages', auth, role('admin'), asyncRoute(async (req, res) => (
  res.set('Cache-Control', 'no-store').json({ conversations: await repository.listAdminConversations(req.user) })
)));
app.get('/api/reports/:id/messages', auth, role('user', 'admin'), asyncRoute(async (req, res) => {
  const result = await repository.listReportMessages(req.user, req.params.id);
  if (result.kind === 'not_found') return res.set('Cache-Control', 'no-store').status(404).json({ error: 'Conversation not found.' });
  return res.set('Cache-Control', 'no-store').json({ report: result.report, messages: result.messages });
}));
app.get('/api/messages/:id/attachment', auth, role('user', 'admin'), asyncRoute(async (req, res, next) => {
  const result = await repository.getMessageAttachment(req.user, req.params.id);
  if (!result) return res.set('Cache-Control', 'no-store').status(404).json({ error: 'Attachment not found.' });
  const filePath = path.resolve(messageUploadsDir, result.attachment.storageKey);
  if (path.dirname(filePath) !== messageUploadsDir) {
    return res.set('Cache-Control', 'no-store').status(404).json({ error: 'Attachment not found.' });
  }
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    if (persistence.mode === 'mongodb' && repository.getMessageUpload) {
      const doc = await repository.getMessageUpload(result.attachment.storageKey);
      if (doc && doc.data) {
        try { fs.writeFileSync(filePath, doc.data); } catch {}
        return res
          .set('Cache-Control', 'private, no-store')
          .type(result.attachment.contentType || doc.mimetype)
          .send(Buffer.isBuffer(doc.data) ? doc.data : Buffer.from(doc.data.buffer || doc.data));
      }
    }
    return res.set('Cache-Control', 'no-store').status(404).json({ error: 'Attachment not found.' });
  }
  return res
    .set('Cache-Control', 'private, no-store')
    .type(result.attachment.contentType)
    .sendFile(filePath, { cacheControl: false }, (error) => {
      if (error && !res.headersSent) next(error);
    });
}));
app.post('/api/reports/:id/messages', auth, role('user', 'admin'), messageAttachmentUpload.single('attachment'), validateMessageAttachment, asyncRoute(async (req, res) => {
  const parsed = messageSchema.safeParse(req.body);
  const cleanupAttachment = () => removeTemporaryUploads(req.file ? [req.file] : []);
  if (!parsed.success) {
    cleanupAttachment();
    return res.set('Cache-Control', 'no-store').status(400).json({ error: 'Enter a message up to 1500 characters, attach an image, or both.' });
  }
  const body = typeof parsed.data.body === 'string' ? parsed.data.body : '';
  if (!body.trim() && !req.messageAttachment) {
    cleanupAttachment();
    return res.set('Cache-Control', 'no-store').status(400).json({ error: 'Enter a message or attach an image.' });
  }
  if (req.file && persistence.mode === 'mongodb' && repository.saveMessageUpload) {
    try {
      await repository.saveMessageUpload(req.file.filename, {
        data: fs.readFileSync(req.file.path),
        mimetype: req.file.mimetype,
      });
    } catch (err) {
      console.error('Failed to persist message upload to MongoDB:', err);
    }
  }
  let result;
  try {
    result = await repository.sendReportMessage(req.user, req.params.id, body, req.messageAttachment || null);
  } catch (error) {
    cleanupAttachment();
    throw error;
  }
  if (result.kind !== 'created') cleanupAttachment();
  if (result.kind === 'not_found') return res.set('Cache-Control', 'no-store').status(404).json({ error: 'Conversation not found.' });
  if (result.kind === 'forbidden') return res.set('Cache-Control', 'no-store').status(403).json({ error: 'You do not have permission to send a message here.' });
  if (result.kind === 'invalid_message') return res.set('Cache-Control', 'no-store').status(400).json({ error: 'Enter a message up to 1500 characters, attach an image, or both.' });
  if (result.kind === 'invalid_attachment') return res.set('Cache-Control', 'no-store').status(400).json({ error: 'The image attachment is invalid.' });
  if (result.kind === 'duplicate') return res.set('Cache-Control', 'no-store').status(409).json({ error: 'This message was already sent. Please wait before sending it again.' });
  if (result.kind === 'admin_unavailable') return res.set('Cache-Control', 'no-store').status(503).json({ error: 'Messaging is temporarily unavailable. Please try again later.' });
  return res.set('Cache-Control', 'no-store').status(201).json({ message: result.message });
}));
app.delete('/api/messages/:id', auth, role('user', 'admin'), asyncRoute(async (req, res) => {
  const result = await repository.deleteReportMessage(req.user, req.params.id);
  if (result.kind === 'not_found') return res.set('Cache-Control', 'no-store').status(404).json({ error: 'Message not found.' });
  if (result.kind === 'already_deleted') return res.set('Cache-Control', 'no-store').status(409).json({ error: 'This message was already removed.' });
  return res.set('Cache-Control', 'no-store').json({ message: result.message });
}));
app.post('/api/reports/:id/messages/read', auth, role('user', 'admin'), asyncRoute(async (req, res) => {
  const result = await repository.markReportMessagesRead(req.user, req.params.id);
  if (result.kind === 'not_found') return res.set('Cache-Control', 'no-store').status(404).json({ error: 'Conversation not found.' });
  return res.set('Cache-Control', 'no-store').json({ ok: true, marked: result.marked });
}));

app.get('/api/match-verifications', auth, role('user', 'admin'), asyncRoute(async (req, res) => (
  res.set('Cache-Control', 'no-store').json({ verifications: await repository.listMatchVerifications(req.user) })
)));
app.post('/api/admin/match-verifications', auth, role('admin'), asyncRoute(async (req, res) => {
  const parsed = matchVerificationSchema.safeParse(req.body);
  if (!parsed.success) return res.set('Cache-Control', 'no-store').status(400).json({ error: 'Choose valid lost and found reports.' });
  const result = await repository.createMatchVerification(req.user, parsed.data);
  if (result.kind === 'not_found') return res.set('Cache-Control', 'no-store').status(404).json({ error: 'The selected reports or customer are unavailable.' });
  if (result.kind === 'ineligible') return res.set('Cache-Control', 'no-store').status(409).json({ error: 'This possible match is no longer eligible for customer confirmation.' });
  if (result.kind === 'duplicate') return res.set('Cache-Control', 'no-store').status(409).json({ error: 'A customer-confirmation request is already pending for this match.' });
  if (result.kind === 're_request_required') return res.set('Cache-Control', 'no-store').status(409).json({ error: 'This match already has a request history. Confirm that you want to send a new request.' });
  return res.set('Cache-Control', 'no-store').status(201).json({ verification: result.verification });
}));
app.post('/api/match-verifications/:id/respond', auth, role('user'), asyncRoute(async (req, res) => {
  const parsed = matchResponseSchema.safeParse(req.body);
  if (!parsed.success) return res.set('Cache-Control', 'no-store').status(400).json({ error: 'Choose a valid confirmation response.' });
  const result = await repository.respondMatchVerification(req.user, req.params.id, parsed.data.response);
  if (result.kind === 'not_found') return res.set('Cache-Control', 'no-store').status(404).json({ error: 'Confirmation request not found.' });
  if (result.kind === 'invalid_response') return res.set('Cache-Control', 'no-store').status(400).json({ error: 'Choose a valid confirmation response.' });
  if (result.kind === 'invalid_transition') return res.set('Cache-Control', 'no-store').status(409).json({ error: 'This confirmation request has already been answered.' });
  if (result.kind === 'ineligible') return res.set('Cache-Control', 'no-store').status(409).json({ error: 'This possible match is no longer eligible for review.' });
  if (result.kind === 'admin_unavailable') return res.set('Cache-Control', 'no-store').status(503).json({ error: 'Confirmation is temporarily unavailable. Please try again later.' });
  return res.set('Cache-Control', 'no-store').json({ verification: result.verification });
}));
app.post('/api/admin/match-verifications/:id/review', auth, role('admin'), asyncRoute(async (req, res) => {
  const result = await repository.reviewMatchVerification(req.user, req.params.id);
  if (result.kind === 'not_found') return res.set('Cache-Control', 'no-store').status(404).json({ error: 'Confirmation request not found.' });
  if (result.kind === 'invalid_transition') return res.set('Cache-Control', 'no-store').status(409).json({ error: 'This confirmation response is not ready for review.' });
  return res.set('Cache-Control', 'no-store').json({ verification: result.verification });
}));

app.get('/api/assets', auth, asyncRoute(async (req, res) => res.set('Cache-Control', 'no-store').json({ assets: await repository.listAssets(req.user) })));
app.get('/api/assets/:id/image', auth, asyncRoute(async (req, res, next) => {
  const result = await repository.getAssetImage(req.user, req.params.id);
  if (!result) return res.set('Cache-Control', 'no-store').status(404).json({ error: 'Asset image not found.' });
  const filePath = path.resolve(assetUploadsDir, result.attachment.storageKey);
  if (path.dirname(filePath) !== assetUploadsDir) {
    return res.set('Cache-Control', 'no-store').status(404).json({ error: 'Asset image not found.' });
  }
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    if (persistence.mode === 'mongodb' && repository.getAssetUpload) {
      const doc = await repository.getAssetUpload(result.attachment.storageKey);
      if (doc && doc.data) {
        try { fs.writeFileSync(filePath, doc.data); } catch {}
        return res
          .set('Cache-Control', 'private, no-store')
          .type(result.attachment.contentType || doc.mimetype)
          .send(Buffer.isBuffer(doc.data) ? doc.data : Buffer.from(doc.data.buffer || doc.data));
      }
    }
    return res.set('Cache-Control', 'no-store').status(404).json({ error: 'Asset image not found.' });
  }
  return res
    .set('Cache-Control', 'private, no-store')
    .type(result.attachment.contentType)
    .sendFile(filePath, { cacheControl: false }, (error) => {
      if (error && !res.headersSent) next(error);
    });
}));
app.post('/api/assets', auth, assetImageUpload.single('image'), validateAssetImage, asyncRoute(async (req, res) => {
  const parsed = z.object({ item: z.string().min(2), category: z.string(), brand: z.string().optional(), color: z.string().optional(), description: z.string().max(1000).optional(), privateIdentifier: z.string().max(120).optional() }).safeParse(req.body);
  if (!parsed.success) { removeTemporaryUploads(req.file ? [req.file] : []); return res.status(400).json({ error: 'Please provide an item name and category.' }); }
  if (req.file && persistence.mode === 'mongodb' && repository.saveAssetUpload) {
    try {
      await repository.saveAssetUpload(req.file.filename, {
        data: fs.readFileSync(req.file.path),
        mimetype: req.file.mimetype,
      });
    } catch (err) {
      console.error('Failed to persist asset upload to MongoDB:', err);
    }
  }
  let asset;
  try {
    asset = await repository.createAsset(req.user, {
      ...parsed.data,
      privateIdentifierHash: parsed.data.privateIdentifier ? hashSecret(parsed.data.privateIdentifier) : null,
      image: req.assetImage || null,
    });
  } catch (error) {
    removeTemporaryUploads(req.file ? [req.file] : []);
    throw error;
  }
  return res.set('Cache-Control', 'no-store').status(201).json({ asset });
}));
app.post('/api/admin/assets/:id/archive', auth, role('admin'), asyncRoute(async (req, res) => {
  const parsed = assetArchiveSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Enter an archive reason of at least 8 characters.' });
  const result = await repository.archiveAsset(req.user, req.params.id, parsed.data.reason);
  if (result.kind === 'not_found') return res.status(404).json({ error: 'Asset not found.' });
  if (result.kind === 'already_archived') return res.status(409).json({ error: 'This item profile is already archived.' });
  return res.set('Cache-Control', 'no-store').json({ asset: result.asset });
}));
app.get('/api/notifications', auth, asyncRoute(async (req, res) => res.json({ notifications: await repository.listNotifications(req.user) })));
app.post('/api/notifications/:id/read', auth, asyncRoute(async (req, res) => { await repository.markNotificationRead(req.user, req.params.id); return res.json({ ok: true }); }));
app.get('/api/organization/overview', auth, role('staff', 'admin'), asyncRoute(async (req, res) => {
  const overview = await repository.getOrganizationOverview(req.user);
  if (!overview) return res.status(404).json({ error: 'Organization not found.' });
  return res.json({ reports: overview.reports.map(clean), claims: overview.claims, audits: overview.audits });
}));
app.patch('/api/claims/:id', auth, role('staff', 'admin'), asyncRoute(async (req, res) => {
  const parsed = claimReviewSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Complete the reviewer note and ownership-verification checklist.' });
  const result = await repository.reviewClaim(req.user, req.params.id, parsed.data);
  if (result.kind === 'not_found') return res.status(404).json({ error: 'Claim not found.' });
  if (result.kind === 'invalid_transition') return res.status(409).json({ error: 'This claim cannot transition to that review state.' });
  if (result.kind === 'invalid_verification') return res.status(400).json({ error: 'Complete the reviewer note and ownership-verification checklist.' });
  if (result.kind === 'insufficient_verification') return res.status(400).json({ error: 'Approval requires all ownership checks and either a proof reference or an explicit not-applicable selection.' });
  return res.json({ claim: result.claim });
}));
app.post('/api/reports/:id/handover', auth, role('staff', 'admin'), asyncRoute(async (req, res) => {
  const parsed = z.object({ authority: z.string().min(2), contact: z.string().max(120).optional(), reference: z.string().max(100).optional(), notes: z.string().max(1000).optional(), date: z.string().optional() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Authority name is required.' });
  const handover = await repository.createHandover(req.user, req.params.id, parsed.data);
  return handover ? res.status(201).json({ handover }) : res.status(404).json({ error: 'Report not found.' });
}));
app.post('/api/admin/users/:id/password-reset', auth, role('admin'), asyncRoute(async (req, res) => {
  const token = crypto.randomBytes(32).toString('base64url');
  const expiresAt = Date.now() + 30 * 60 * 1000;
  const issued = await repository.issuePasswordReset(req.user, req.params.id, { hash: hashSecret(token), expiresAt });
  if (!issued) return res.status(404).json({ error: 'User not found.' });
  return res.set('Cache-Control', 'no-store').status(201).json({ resetToken: token, expiresAt: new Date(expiresAt).toISOString() });
}));
app.get('/api/admin/claims/:id/private-note', auth, role('admin'), asyncRoute(async (req, res) => {
  try {
    const note = await repository.getAdminClaimPrivateNote(req.user, req.params.id);
    if (!note) return res.set('Cache-Control', 'no-store').status(404).json({ error: 'Claim not found.' });
    return res.set('Cache-Control', 'no-store').json({ note: note.note });
  } catch {
    console.error('protected private-note access is unavailable');
    return res.set('Cache-Control', 'no-store').status(503).json({ error: 'Private note access is temporarily unavailable.' });
  }
}));
app.get('/api/admin/overview', auth, role('admin'), asyncRoute(async (req, res) => {
  const overview = await repository.getAdminOverview(req.user);
  const reports = await repository.listMatchReports(req.user);
  const baseMatches = buildMatches(reports, null, { clean, publicReport });
  const matches = await enhanceMatchesWithAI(baseMatches, {
    getImageBuffer: getImageBufferForReport,
    apiKey: process.env.GEMINI_API_KEY || process.env.AI_API_KEY,
  });
  return res.json({
    mode: 'demo',
    ...overview,
    users: overview.users.map(publicUser),
    matches,
  });
}));
app.patch('/api/admin/users/:id', auth, role('admin'), asyncRoute(async (req, res) => {
  const { role: nextRole, orgId } = req.body;
  if (!['user', 'staff', 'admin'].includes(nextRole)) return res.status(400).json({ error: 'Invalid role.' });
  const result = await repository.updateAdminUser(req.user, req.params.id, { role: nextRole, orgId });
  if (result.kind === 'not_found') return res.status(404).json({ error: 'User not found.' });
  if (result.kind === 'self_demotion') return res.status(400).json({ error: 'You cannot remove your own administrator role.' });
  if (result.kind === 'last_admin') return res.status(409).json({ error: 'At least one administrator must remain.' });
  if (result.kind === 'invalid_organization') return res.status(400).json({ error: 'Choose an existing organization for staff membership.' });
  return res.json({ user: publicUser(result.user) });
}));
app.post('/api/admin/organizations', auth, role('admin'), asyncRoute(async (req, res) => {
  const parsed = z.object({ name: z.string().min(2).max(120), type: z.string().min(2).max(60) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Enter an organization name and type.' });
  return res.status(201).json({ organization: await repository.createOrganization(req.user, parsed.data) });
}));
app.patch('/api/admin/organizations/:id', auth, role('admin'), asyncRoute(async (req, res) => {
  const parsed = z.object({ name: z.string().min(2).max(120), type: z.string().min(2).max(60) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Enter an organization name and type.' });
  const organization = await repository.updateOrganization(req.user, req.params.id, parsed.data);
  return organization ? res.json({ organization }) : res.status(404).json({ error: 'Organization not found.' });
}));

app.use('/api', (_req, res) => res.status(404).json({ error: 'API route not found.' }));

app.use((error, req, res, next) => {
  console.error('request error', error.message);
  removeTemporaryUploads(req.file ? [req.file] : req.files);
  const status = error.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
  const message = error.code === 'LIMIT_FILE_SIZE'
    ? 'Images must be under 5 MB.'
    : error.code === 'UNSUPPORTED_IMAGE_TYPE'
      ? 'Only JPEG, PNG, and WebP images are supported.'
      : 'Request could not be processed.';
  res.status(status).json({ error: message });
});
const webDist = path.join(projectRoot, 'dist');
if (fs.existsSync(webDist)) {
  app.use(express.static(webDist));
  app.get('*', (req, res, next) => (req.path.startsWith('/api/') || req.path.startsWith('/uploads/')) ? next() : res.sendFile(path.join(webDist, 'index.html')));
}

export { app, repository, validateReportDate, jwtSecret };
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  app.listen(port, () => console.log(`OWNTRACE API listening on ${port} (${demo ? 'demo' : 'configured'} mode; ${persistence.mode} persistence)`));
}
