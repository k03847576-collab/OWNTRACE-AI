import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createPostgresRepository } from '../server/data/postgres-repository.js';

const stagingRoot = path.resolve('database/supabase');
const preflightPath = path.join(stagingRoot, '0000_preflight_readonly.sql');
const bootstrapPath = path.join(stagingRoot, '0001_staging_core_read_api.sql');
const fixturePath = path.join(stagingRoot, 'fixtures', '0001_synthetic_core_read_fixture.sql');

const syntheticOwnerId = '10000000-0000-4000-8000-000000000001';
const syntheticOwnerReportId = '20000000-0000-4000-8000-000000000001';
const syntheticOtherReportId = '20000000-0000-4000-8000-000000000002';

function executableSql(source) {
  return source
    .replace(/--[^\n]*/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '');
}

test('Supabase staging preflight is catalog-only and bootstrap keeps runtime function-only', () => {
  const preflight = fs.readFileSync(preflightPath, 'utf8');
  const bootstrap = fs.readFileSync(bootstrapPath, 'utf8');
  const fixture = fs.readFileSync(fixturePath, 'utf8');
  const preflightStatements = executableSql(preflight);

  assert.match(preflight, /READ-ONLY/i);
  assert.match(preflight, /pg_roles/i);
  assert.match(preflight, /pg_extension/i);
  assert.match(preflight, /storage\.buckets/i);
  assert.match(preflight, /schema_migrations/i);
  for (const statement of preflightStatements.split(';').map((value) => value.trim()).filter(Boolean)) {
    assert.match(statement, /^SELECT\b/i, `preflight must remain SELECT-only: ${statement.slice(0, 80)}`);
  }

  assert.match(bootstrap, /CREATE SCHEMA owntrace AUTHORIZATION owntrace_function_owner/i);
  assert.match(bootstrap, /SET LOCAL ROLE owntrace_function_owner/i);
  assert.match(bootstrap, /ENABLE ROW LEVEL SECURITY/);
  assert.match(bootstrap, /REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA owntrace FROM PUBLIC, owntrace_runtime/i);
  assert.match(bootstrap, /REVOKE ALL PRIVILEGES ON ALL FUNCTIONS IN SCHEMA owntrace FROM PUBLIC, owntrace_runtime/i);
  assert.match(bootstrap, /SECURITY DEFINER/);
  assert.match(bootstrap, /SET search_path = ''/);
  assert.match(bootstrap, /staging_runtime_login_is_allowed/i);
  assert.match(bootstrap, /session_user <> 'owntrace_function_owner'/i);
  assert.match(bootstrap, /GRANT EXECUTE ON FUNCTION owntrace\.staging_list_reports\(text\) TO owntrace_runtime/i);
  assert.doesNotMatch(bootstrap, /GRANT (?:SELECT|INSERT|UPDATE|DELETE) ON ALL TABLES IN SCHEMA owntrace TO owntrace_runtime/i);

  assert.match(fixture, /Synthetic staging owner/i);
  assert.match(fixture, /synthetic\.invalid/i);
  assert.match(fixture, /SET LOCAL ROLE owntrace_function_owner/i);
  assert.match(fixture, /synthetic read fixture requires empty staging core tables/i);
});

test('Supabase staging connection probe is explicit, fixture-scoped, read-only, and skipped by default', {
  skip: process.env.OWNTRACE_RUN_SUPABASE_STAGING_TEST !== 'approved',
}, async () => {
  // Intentionally read this only after an operator has explicitly opted in.
  // It must be injected by server-side secret storage and is never logged.
  const connectionString = process.env.OWNTRACE_STAGING_DATABASE_URL;
  assert.ok(connectionString, 'OWNTRACE_STAGING_DATABASE_URL is required after explicit operator approval.');

  const repository = await createPostgresRepository({
    connectionString,
    max: 1,
    idleTimeoutMillis: 1_000,
    connectionTimeoutMillis: 10_000,
    ssl: { rejectUnauthorized: true },
  });
  try {
    assert.deepEqual(await repository.healthCheck(), { ok: true, mode: 'postgres' });

    const sessionUser = await repository.getSessionUser(syntheticOwnerId, 0);
    assert.equal(sessionUser?.databaseId, syntheticOwnerId);
    assert.equal(sessionUser?.email, 'staging-owner@synthetic.invalid');

    const signInUser = await repository.findUserByEmail('staging-owner@synthetic.invalid');
    assert.equal(signInUser?.databaseId, syntheticOwnerId);

    const reports = await repository.listReports({ databaseId: syntheticOwnerId }, 'lost');
    assert.deepEqual(reports.map((report) => report.databaseId), [syntheticOwnerReportId]);

    const ownReport = await repository.getReport({ databaseId: syntheticOwnerId }, syntheticOwnerReportId);
    assert.equal(ownReport?.databaseId, syntheticOwnerReportId);
    assert.equal(ownReport?.ref, 'STAGE-READ-OWNER-001');

    const otherReport = await repository.getReport({ databaseId: syntheticOwnerId }, syntheticOtherReportId);
    assert.equal(otherReport, null);

    await assert.rejects(repository.createReport(), /read-only PostgreSQL staging milestone/i);
    await assert.rejects(repository.listAssets(), /read-only PostgreSQL staging milestone/i);
    await assert.rejects(repository.sendReportMessage(), /Customer messaging is unavailable/i);
  } finally {
    await repository.close();
  }
});
