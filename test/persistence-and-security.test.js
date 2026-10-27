import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { resolvePersistenceConfig } from '../server/config/persistence.js';
import { createJsonRepository } from '../server/data/json-repository.js';
import { createJsonApplicationRepository } from '../server/data/json-application-repository.js';
import { APPLICATION_REPOSITORY_METHODS, assertApplicationRepository } from '../server/data/repository.js';
import { PostgresRepository } from '../server/data/postgres-repository.js';
import { findUserFromToken, signUserToken } from '../server/services/auth-tokens.js';
import { canAccessPrivateReportImage } from '../server/storage/private-image-access.js';
import { assertSafeImportExecution, buildLegacyImportPlan, reconcileImportPlan, validateLegacyStore } from '../server/import/legacy-import.js';
import { buildMatches } from '../server/services/matcher.js';

test('JSON repository creates, persists, normalizes, and rolls back fixture state', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'owntrace-repository-test-'));
  const dataFile = path.join(root, 'store.json');
  try {
    const repository = createJsonRepository({ dataFile, seed: { users: [{ id: 'u1' }] } });
    const state = repository.load();
    assert.equal(state.users[0].id, 'u1');
    assert.deepEqual(state.reports, []);
    repository.transaction((draft) => draft.organizations.push({ id: 'o1' }));
    assert.equal(JSON.parse(fs.readFileSync(dataFile, 'utf8')).organizations[0].id, 'o1');
    assert.throws(() => repository.transaction(() => { throw new Error('fail'); }), /fail/);
    assert.equal(repository.state.organizations.length, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('JSON and PostgreSQL repositories implement the full route-level persistence contract', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'owntrace-application-contract-test-'));
  try {
    const jsonRepository = createJsonApplicationRepository({ dataFile: path.join(root, 'store.json'), seed: { users: [] } });
    const postgresRepository = new PostgresRepository({ pool: { connect: async () => ({ query: async () => ({ rows: [] }), release() {} }), end: async () => {} } });
    assert.equal(assertApplicationRepository(jsonRepository), jsonRepository);
    assert.equal(assertApplicationRepository(postgresRepository), postgresRepository);
    assert.equal(APPLICATION_REPOSITORY_METHODS.every((method) => typeof jsonRepository[method] === 'function'), true);
    assert.equal(APPLICATION_REPOSITORY_METHODS.every((method) => typeof postgresRepository[method] === 'function'), true);
    await assert.rejects(postgresRepository.getAdminClaimPrivateNote({ id: 'admin', role: 'admin' }, 'claim'), /Private claim notes are unavailable/);
    await assert.rejects(postgresRepository.reviewClaim({ id: 'admin', role: 'admin' }, 'claim', {}), /Ownership review is unavailable/);
    await assert.rejects(postgresRepository.listCustomerConversations(), /Customer messaging is unavailable/);
    await assert.rejects(postgresRepository.listAdminConversations(), /Customer messaging is unavailable/);
    await assert.rejects(postgresRepository.createMatchVerification(), /Match confirmation is unavailable/);
    for (const [method, args] of [
      ['createReport', []], ['updateReportStatus', []], ['listAssets', []], ['createAsset', []],
      ['listNotifications', []], ['markNotificationRead', []], ['getOrganizationOverview', []],
      ['createHandover', []], ['issuePasswordReset', []], ['getAdminOverview', []],
      ['updateAdminUser', []], ['createOrganization', []], ['updateOrganization', []],
    ]) {
      await assert.rejects(postgresRepository[method](...args), /read-only PostgreSQL staging milestone/i, method);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('persistence configuration defaults to JSON and never silently accepts an invalid PostgreSQL selection', () => {
  assert.deepEqual(resolvePersistenceConfig({}), { mode: 'json' });
  assert.throws(() => resolvePersistenceConfig({ PERSISTENCE_MODE: 'postgres' }), /requires DATABASE_URL/);
  const config = resolvePersistenceConfig({
    PERSISTENCE_MODE: 'postgres',
    DATABASE_URL: 'postgresql://owntrace_app.projectref:placeholder@aws-0-ap-south-1.pooler.supabase.com:5432/postgres?sslmode=require',
  });
  assert.equal(config.mode, 'postgres');
  assert.equal(config.pool.max, 10);
  assert.throws(() => resolvePersistenceConfig({
    PERSISTENCE_MODE: 'postgres',
    DATABASE_URL: 'postgresql://owntrace_app.projectref:placeholder@localhost:5432/postgres?sslmode=require',
  }), /Session Pooler host/);
  assert.throws(() => resolvePersistenceConfig({
    PERSISTENCE_MODE: 'postgres',
    DATABASE_URL: 'postgresql://owntrace_app.projectref:placeholder@aws-0-ap-south-1.pooler.supabase.com:5432/postgres',
  }), /require TLS/);
  assert.throws(() => resolvePersistenceConfig({ PERSISTENCE_MODE: 'memory' }), /must be either/);
});

test('PostgreSQL mode fails before it can create a database pool', () => {
  const result = spawnSync(process.execPath, ['--input-type=module', '--eval', "import './server/index.js';"], {
    cwd: path.resolve('.'),
    env: {
      ...process.env,
      OWNTRACE_SKIP_ENV_FILE: 'true',
      PERSISTENCE_MODE: 'postgres',
      DATABASE_URL: 'postgresql://owntrace_app.projectref:placeholder@aws-0-ap-south-1.pooler.supabase.com:5432/postgres?sslmode=require',
      JWT_SECRET: 'tests-only-signing-secret-not-for-production',
    },
    encoding: 'utf8',
  });
  assert.notEqual(result.status, 0);
  assert.match(`${result.stdout}${result.stderr}`, /PERSISTENCE_MODE=postgres is disabled/i);
});

test('JWT validation rejects token-version invalidation and malformed tokens', () => {
  const secret = 'test-secret';
  const user = { id: 'user-1', tokenVersion: 2 };
  const token = signUserToken(user, secret, '1h');
  assert.equal(findUserFromToken(token, [user], secret)?.id, 'user-1');
  assert.equal(findUserFromToken(token, [{ ...user, tokenVersion: 3 }], secret), null);
  assert.equal(findUserFromToken('bad-token', [user], secret), null);
});

test('PostgreSQL repository uses transaction-local parameterized security context and rolls back errors', async () => {
  const queries = [];
  let releases = 0;
  const client = {
    async query(text, values) {
      queries.push({ text, values });
      if (text === 'SELECT 1 AS ok') return { rows: [{ ok: 1 }] };
      if (text === 'BROKEN') throw new Error('database write failed');
      return { rows: [] };
    },
    release() { releases += 1; },
  };
  const repository = new PostgresRepository({ pool: { connect: async () => client, end: async () => {} } });
  assert.equal((await repository.healthCheck()).ok, true);
  const result = await repository.withUserTransaction({ userId: 'u1', role: 'staff', organizationId: 'o1' }, (db) => db.query('SELECT $1::text AS value', ['safe-value']));
  assert.deepEqual(result.rows, []);
  await assert.rejects(() => repository.withUserTransaction({}, (db) => db.query('BROKEN')), /database write failed/);
  assert.ok(queries.some((query) => query.text === 'SELECT set_config($1, $2, true)' && Array.isArray(query.values)));
  assert.equal(queries.some((query) => query.values?.[0] === 'app.user_role' || query.values?.[0] === 'app.organization_id'), false);
  assert.ok(queries.some((query) => query.text === 'ROLLBACK'));
  assert.equal(releases, 3);
});

test('import planning excludes demo data by default, validates references, and refuses execution', () => {
  const fixture = {
    users: [{ id: 'demo-user', email: 'demo@example.local' }, { id: 'u1', email: 'user@example.test' }],
    organizations: [], assets: [],
    reports: [{ id: 'r1', ownerId: 'u1', type: 'lost' }],
    claims: [], notifications: [], audits: [], handover: [], passwordResets: [], oauthExchanges: [],
  };
  assert.equal(validateLegacyStore(fixture).valid, true);
  const plan = buildLegacyImportPlan(fixture, { importRunStartedAt: '2026-01-01T00:00:00.000Z' });
  assert.equal(plan.plannedCounts.users, 1);
  assert.equal(plan.skippedDemoCounts.users, 1);
  assert.equal(plan.mappings.some((mapping) => mapping.legacyId === 'demo-user'), false);
  assert.equal(reconcileImportPlan(plan, { users: 1, reports: 1 }).users.matches, true);
  const danglingAfterDemoFilter = buildLegacyImportPlan({
    users: [{ id: 'demo-user', email: 'demo@example.local' }],
    organizations: [],
    assets: [{ id: 'asset-1', ownerId: 'demo-user' }],
    reports: [], claims: [], notifications: [], audits: [], handover: [], passwordResets: [], oauthExchanges: [],
  });
  assert.equal(danglingAfterDemoFilter.validation.valid, false);
  assert.ok(danglingAfterDemoFilter.validation.errors.some((error) => error.code === 'reference_excluded_by_demo_filter:ownerId'));
  assert.throws(() => assertSafeImportExecution({ execute: true, target: 'production' }), /staging/);
  assert.throws(() => assertSafeImportExecution({ execute: true, target: 'staging', environment: 'staging' }), /not enabled/);
});

test('matching recognizes a PostgreSQL internal owner identifier without exposing it in responses', () => {
  const user = { id: 'legacy-user', databaseId: 'db-user', role: 'user' };
  const reports = [
    { id: 'lost-1', type: 'lost', item: 'Blue bag', category: 'Bags', color: 'Blue', description: 'Blue bag with plain strap.', ownerId: 'db-user', ownerDatabaseId: 'db-user' },
    { id: 'found-1', type: 'found', item: 'Blue bag', category: 'Bags', color: 'Blue', description: 'Private found details.', ownerId: 'db-staff', ownerDatabaseId: 'db-staff' },
  ];
  const matches = buildMatches(reports, user, {
    clean: (report) => ({ id: report.id, type: report.type, item: report.item, category: report.category, color: report.color, description: report.description }),
    publicReport: (report) => ({ id: report.id, type: report.type, item: report.item, category: report.category, color: report.color, description: 'redacted' }),
  });
  assert.equal(matches.length, 1);
  assert.equal(matches[0].lost.id, 'lost-1');
  assert.equal(matches[0].found.description, 'redacted');
});

test('private image policy requires ownership, scoped staff access, admin access, or a live grant', () => {
  const report = { id: 'r1', ownerId: 'u1', orgId: 'o1' };
  assert.equal(canAccessPrivateReportImage({ user: { id: 'u1', role: 'user' }, report }), true);
  assert.equal(canAccessPrivateReportImage({ user: { id: 'staff', role: 'staff', orgId: 'o2' }, report }), false);
  assert.equal(canAccessPrivateReportImage({ user: { id: 'staff', role: 'staff', orgId: 'o1' }, report }), true);
  assert.equal(canAccessPrivateReportImage({ user: { id: 'u2', role: 'user' }, report, grant: { reportId: 'r1', userId: 'u2', expiresAt: '2999-01-01T00:00:00.000Z' } }), true);
});

test('reviewed migration files declare legacy mapping, date-only report fields, RLS, and no frontend grants', () => {
  const migrationRoot = path.resolve('database/migrations');
  const core = fs.readFileSync(path.join(migrationRoot, '0001_owntrace_core.sql'), 'utf8');
  const rls = fs.readFileSync(path.join(migrationRoot, '0002_owntrace_rls.sql'), 'utf8');
  const hardening = fs.readFileSync(path.join(migrationRoot, '0003_runtime_auth_and_policy_hardening.sql'), 'utf8');
  assert.match(core, /report_date date NOT NULL/i);
  assert.match(core, /legacy_id_map/i);
  assert.match(core, /import_runs/i);
  assert.match(rls, /ENABLE ROW LEVEL SECURITY/i);
  assert.match(hardening, /NO FORCE ROW LEVEL SECURITY/i);
  assert.match(hardening, /SECURITY DEFINER/i);
  assert.match(hardening, /REVOKE ALL ON owntrace\.schema_migrations FROM owntrace_runtime/i);
  assert.match(rls, /REVOKE ALL ON ALL TABLES IN SCHEMA owntrace FROM anon, authenticated/i);
});
