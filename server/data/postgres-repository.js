function mapUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    databaseId: row.database_id ?? row.databaseId,
    name: row.name,
    email: row.email,
    password: row.password_hash ?? row.password ?? null,
    role: row.role,
    orgId: row.organization_id ?? row.orgId ?? null,
    organizationId: row.organization_database_id ?? row.organizationId ?? null,
    tokenVersion: Number(row.token_version ?? row.tokenVersion ?? 0),
    googleSub: row.google_sub ?? row.googleSub ?? null,
  };
}

function mapReport(row) {
  if (!row) return null;
  return {
    id: row.id, databaseId: row.databaseId, ref: row.ref, type: row.type,
    item: row.item, category: row.category, color: row.color, description: row.description,
    location: row.location, date: row.date, custody: row.custody, status: row.status,
    ownerId: row.ownerId ?? row.ownerDatabaseId, ownerDatabaseId: row.ownerDatabaseId,
    orgId: row.orgId, organizationId: row.organizationId, demo: Boolean(row.demo),
    image: row.image || '', createdAt: row.createdAt,
  };
}

function applicationError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function stagingUnavailable(feature) {
  return applicationError(
    'postgres_staging_unavailable',
    `${feature} is unavailable in the read-only PostgreSQL staging milestone. JSON persistence remains the active implementation.`,
  );
}

/**
 * Route-level PostgreSQL persistence for the deliberately narrow staging
 * milestone. Only authentication lookups and redacted report reads have a
 * reviewed function contract; every other route operation fails closed.
 */
export class PostgresRepository {
  #pool;

  constructor({ pool }) {
    if (!pool || typeof pool.connect !== 'function') throw new TypeError('A PostgreSQL pool is required.');
    this.#pool = pool;
  }

  async healthCheck() {
    const client = await this.#pool.connect();
    try {
      const result = await client.query('SELECT 1 AS ok');
      return { ok: result.rows?.[0]?.ok === 1 || result.rows?.[0]?.ok === '1', mode: 'postgres' };
    } finally {
      client.release();
    }
  }

  async withUserTransaction(context, work) {
    const client = await this.#pool.connect();
    try {
      await client.query('BEGIN');
      // SET LOCAL is mandatory with a pool. RLS derives roles and organization
      // membership from this verified database identity, not HTTP input.
      await client.query('SELECT set_config($1, $2, true)', ['app.user_id', context?.userId || '']);
      const result = await work({ query: (text, values = []) => client.query(text, values) });
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch { /* retain original error */ }
      throw error;
    } finally {
      client.release();
    }
  }

  async #preAuth(text, values = []) {
    const result = await this.#pool.query(text, values);
    return result.rows || [];
  }

  async #scoped(actor, work) {
    if (!actor?.databaseId) throw applicationError('unauthorized', 'A verified database user is required.');
    return this.withUserTransaction({
      userId: actor.databaseId,
    }, work);
  }

  async close() { await this.#pool.end(); }

  async getSessionUser(id, tokenVersion) {
    return mapUser((await this.#preAuth('SELECT * FROM owntrace.staging_session_user($1, $2)', [id, Number(tokenVersion || 0)]))[0]);
  }

  async findUserByEmail(email) {
    return mapUser((await this.#preAuth('SELECT * FROM owntrace.staging_user_by_email($1)', [String(email).toLowerCase()]))[0]);
  }

  async findUserByGoogleSub() {
    throw stagingUnavailable('Google OAuth');
  }

  async createSignup() {
    throw stagingUnavailable('Account creation');
  }

  async createGoogleUser() {
    throw stagingUnavailable('Google OAuth');
  }

  async linkGoogleAccount() {
    throw stagingUnavailable('Google OAuth');
  }

  async changePassword() {
    throw stagingUnavailable('Password changes');
  }

  async consumePasswordReset() {
    throw stagingUnavailable('Password reset');
  }

  async createOAuthExchange() {
    throw stagingUnavailable('Google OAuth');
  }

  async consumeOAuthExchange() {
    throw stagingUnavailable('Google OAuth');
  }

  async listReports(actor, type) {
    if (type && !['lost', 'found'].includes(type)) return [];
    return this.#scoped(actor, async (db) => {
      const result = await db.query('SELECT * FROM owntrace.staging_list_reports($1::text)', [type || null]);
      return result.rows.map(mapReport);
    });
  }

  async getReport(actor, reportId) {
    return this.#scoped(actor, async (db) => mapReport((await db.query('SELECT * FROM owntrace.staging_get_report($1::text)', [reportId])).rows[0]));
  }

  async createReport() {
    throw stagingUnavailable('Report creation');
  }

  async updateOwnReport() {
    throw applicationError('report_update_unavailable', 'Customer report editing is unavailable until the PostgreSQL authorization design is approved.');
  }

  async updateReportStatus() {
    throw stagingUnavailable('Report status changes');
  }

  async moderateReport() {
    throw stagingUnavailable('Report moderation');
  }

  async listMatchReports() {
    throw stagingUnavailable('Matching');
  }

  async createClaim() {
    throw stagingUnavailable('Claims');
  }

  async listAssets() { throw stagingUnavailable('Assets'); }

  async createAsset() { throw stagingUnavailable('Assets'); }

  async getAssetImage() {
    throw applicationError('asset_image_unavailable', 'Private asset images are unavailable until the PostgreSQL storage design is approved.');
  }

  async archiveAsset() {
    throw stagingUnavailable('Asset archiving');
  }

  async listNotifications() { throw stagingUnavailable('Notifications'); }

  async markNotificationRead() { throw stagingUnavailable('Notifications'); }

  // These interfaces intentionally fail closed. PostgreSQL mode is disabled,
  // and the reviewed Supabase authorization design has not yet added the
  // required tables and SECURITY DEFINER functions for customer messaging or
  // match confirmation.
  async listCustomerConversations() {
    throw applicationError('messaging_unavailable', 'Customer messaging is unavailable until the PostgreSQL authorization design is approved.');
  }

  async listAdminConversations() {
    throw applicationError('messaging_unavailable', 'Customer messaging is unavailable until the PostgreSQL authorization design is approved.');
  }

  async listReportMessages() {
    throw applicationError('messaging_unavailable', 'Customer messaging is unavailable until the PostgreSQL authorization design is approved.');
  }

  async sendReportMessage() {
    throw applicationError('messaging_unavailable', 'Customer messaging is unavailable until the PostgreSQL authorization design is approved.');
  }

  async deleteReportMessage() {
    throw applicationError('messaging_unavailable', 'Customer messaging is unavailable until the PostgreSQL authorization design is approved.');
  }

  async getMessageAttachment() {
    throw applicationError('messaging_unavailable', 'Customer messaging is unavailable until the PostgreSQL authorization design is approved.');
  }

  async markReportMessagesRead() {
    throw applicationError('messaging_unavailable', 'Customer messaging is unavailable until the PostgreSQL authorization design is approved.');
  }

  async listMatchVerifications() {
    throw applicationError('match_verification_unavailable', 'Match confirmation is unavailable until the PostgreSQL authorization design is approved.');
  }

  async createMatchVerification() {
    throw applicationError('match_verification_unavailable', 'Match confirmation is unavailable until the PostgreSQL authorization design is approved.');
  }

  async respondMatchVerification() {
    throw applicationError('match_verification_unavailable', 'Match confirmation is unavailable until the PostgreSQL authorization design is approved.');
  }

  async reviewMatchVerification() {
    throw applicationError('match_verification_unavailable', 'Match confirmation is unavailable until the PostgreSQL authorization design is approved.');
  }

  async getOrganizationOverview() { throw stagingUnavailable('Organization overview'); }

  async getAdminClaimPrivateNote() {
    throw applicationError('private_note_unavailable', 'Private claim notes are unavailable until the PostgreSQL authorization design is approved.');
  }

  async reviewClaim() {
    // PostgreSQL mode is disabled and its reviewed SECURITY DEFINER design does
    // not yet persist the JSON-mode ownership checklist. Refuse approval rather
    // than silently accepting a weaker review if that mode is enabled by error.
    throw applicationError('ownership_verification_unavailable', 'Ownership review is unavailable until the PostgreSQL authorization design includes the required checklist controls.');
  }

  async createHandover() { throw stagingUnavailable('Handovers'); }

  async issuePasswordReset() { throw stagingUnavailable('Password reset'); }

  async getAdminOverview() { throw stagingUnavailable('Admin overview'); }

  async updateAdminUser() { throw stagingUnavailable('User administration'); }

  async createOrganization() { throw stagingUnavailable('Organization administration'); }

  async updateOrganization() { throw stagingUnavailable('Organization administration'); }
}

export async function createPostgresRepository({ connectionString, pool: poolOptions = {}, ssl, max, idleTimeoutMillis, connectionTimeoutMillis }) {
  if (!connectionString) throw new Error('A PostgreSQL connection string is required.');
  const { Pool } = await import('pg');
  return new PostgresRepository({
    pool: new Pool({
      connectionString,
      max: max ?? poolOptions.max ?? 10,
      idleTimeoutMillis: idleTimeoutMillis ?? poolOptions.idleTimeoutMillis ?? 30_000,
      connectionTimeoutMillis: connectionTimeoutMillis ?? poolOptions.connectionTimeoutMillis ?? 10_000,
      ssl,
      application_name: 'owntrace-api',
    }),
  });
}

export const __testOnly = { mapUser, mapReport };
