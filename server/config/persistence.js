const MODES = new Set(['json', 'postgres', 'mongodb']);
const SESSION_POOLER_PORT = '5432';
const SESSION_POOLER_SUFFIX = '.pooler.supabase.com';

function boundedInteger(value, fallback, { minimum, maximum, name }) {
  if (value == null || value === '') return fallback;
  if (!/^\d+$/.test(String(value))) throw new Error(`${name} must be a whole number.`);
  const parsed = Number(value);
  if (parsed < minimum || parsed > maximum) {
    throw new Error(`${name} must be between ${minimum} and ${maximum}.`);
  }
  return parsed;
}

function parseSessionPoolerUrl(connectionString) {
  let url;
  try {
    url = new URL(connectionString);
  } catch {
    throw new Error('DATABASE_URL must be a valid PostgreSQL Session Pooler URI.');
  }

  if (!['postgres:', 'postgresql:'].includes(url.protocol)) {
    throw new Error('DATABASE_URL must use the postgres:// or postgresql:// scheme.');
  }
  if (!url.hostname.endsWith(SESSION_POOLER_SUFFIX) || url.hostname === 'pooler.supabase.com') {
    throw new Error('DATABASE_URL must use the Supabase Session Pooler host copied from the Connect panel.');
  }
  if ((url.port || SESSION_POOLER_PORT) !== SESSION_POOLER_PORT) {
    throw new Error('DATABASE_URL must use the Supabase Session Pooler port 5432.');
  }
  if (!url.username || !decodeURIComponent(url.username).includes('.')) {
    throw new Error('DATABASE_URL must use a custom runtime login in the form role.project-ref.');
  }
  if (!url.password) {
    throw new Error('DATABASE_URL must include a password supplied only through server-side secret storage.');
  }
  if (url.pathname !== '/postgres') {
    throw new Error('DATABASE_URL must target the postgres database for the configured Supabase project.');
  }

  const sslMode = String(url.searchParams.get('sslmode') || '').toLowerCase();
  if (!['require', 'verify-ca', 'verify-full'].includes(sslMode)) {
    throw new Error('DATABASE_URL must require TLS with sslmode=require, verify-ca, or verify-full.');
  }

  return { sslMode };
}

export function sanitizeMongoUri(uri) {
  if (!uri || typeof uri !== 'string') return uri;
  const trimmed = uri.trim();
  const match = trimmed.match(/^(mongodb(?:\+srv)?:\/\/)([^:]+):(.*)@([^@/]+)(\/.*)?$/);
  if (match) {
    const [, protocol, username, rawPassword, host, rest = ''] = match;
    try {
      const decodedUser = decodeURIComponent(username);
      const decodedPassword = decodeURIComponent(rawPassword);
      return `${protocol}${encodeURIComponent(decodedUser)}:${encodeURIComponent(decodedPassword)}@${host}${rest}`;
    } catch {
      return trimmed;
    }
  }
  return trimmed;
}

export function resolvePersistenceConfig(env = process.env) {
  const mode = String(env.PERSISTENCE_MODE || 'json').trim().toLowerCase();
  if (!MODES.has(mode)) throw new Error('PERSISTENCE_MODE must be either "json", "postgres", or "mongodb".');

  if (mode === 'mongodb') {
    const rawUri = String(env.MONGODB_URI || '').trim();
    if (!rawUri) {
      throw new Error('PERSISTENCE_MODE=mongodb requires MONGODB_URI; refusing to fall back to JSON.');
    }
    const connectionString = sanitizeMongoUri(rawUri);
    const dbName = String(env.MONGODB_DB_NAME || 'owntrace').trim();
    return {
      mode,
      connectionString,
      dbName,
      pool: {
        max: boundedInteger(env.MONGO_POOL_MAX, 10, { minimum: 1, maximum: 50, name: 'MONGO_POOL_MAX' }),
        min: boundedInteger(env.MONGO_POOL_MIN, 1, { minimum: 1, maximum: 10, name: 'MONGO_POOL_MIN' }),
      },
    };
  }

  if (mode === 'postgres') {
    const connectionString = String(env.DATABASE_URL || '').trim();
    if (!connectionString) {
      throw new Error('PERSISTENCE_MODE=postgres requires DATABASE_URL; refusing to fall back to JSON.');
    }
    const { sslMode } = parseSessionPoolerUrl(connectionString);
    return {
      mode,
      connectionString,
      ssl: { rejectUnauthorized: sslMode === 'verify-full' },
      pool: {
        max: boundedInteger(env.PG_POOL_MAX, 10, { minimum: 1, maximum: 20, name: 'PG_POOL_MAX' }),
        idleTimeoutMillis: boundedInteger(env.PG_POOL_IDLE_MS, 30_000, { minimum: 1_000, maximum: 300_000, name: 'PG_POOL_IDLE_MS' }),
        connectionTimeoutMillis: boundedInteger(env.PG_POOL_CONNECTION_TIMEOUT_MS, 10_000, { minimum: 1_000, maximum: 60_000, name: 'PG_POOL_CONNECTION_TIMEOUT_MS' }),
      },
    };
  }

  return { mode: 'json' };
}

export const __testOnly = { parseSessionPoolerUrl, boundedInteger, sanitizeMongoUri };
