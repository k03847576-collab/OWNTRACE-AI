-- OWN_TRACE AI synthetic fixture for the separate Supabase read-only staging
-- milestone. SOURCE-ONLY UNTIL EXPLICITLY APPROVED.
--
-- This fixture contains no JSON-imported data, real user information, uploads,
-- credentials, or production identifiers. It is intentionally outside the
-- migration history: run it only after the reviewed bootstrap on a disposable
-- staging target, and only to support the opt-in read-path test.

BEGIN;

SET LOCAL ROLE owntrace_function_owner;

-- Avoid mixing fixtures with any pre-existing records. A failed check rolls
-- back the entire transaction without changing the target.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM owntrace.organizations)
     OR EXISTS (SELECT 1 FROM owntrace.users)
     OR EXISTS (SELECT 1 FROM owntrace.reports) THEN
    RAISE EXCEPTION 'synthetic read fixture requires empty staging core tables';
  END IF;
END
$$;

INSERT INTO owntrace.organizations (id, name, type)
VALUES ('10000000-0000-4000-8000-000000000010', 'Synthetic staging organization', 'Staging test');

-- password_hash is deliberately a non-working fixture marker. This SQL never
-- creates a usable password or an application account for a person.
INSERT INTO owntrace.users (id, name, email, password_hash, role)
VALUES
  ('10000000-0000-4000-8000-000000000001', 'Synthetic staging owner', 'staging-owner@synthetic.invalid', 'synthetic-fixture-not-a-password-hash', 'user'),
  ('10000000-0000-4000-8000-000000000002', 'Synthetic staging other owner', 'staging-other@synthetic.invalid', 'synthetic-fixture-not-a-password-hash', 'user');

INSERT INTO owntrace.reports (
  id, reference, type, owner_id, organization_id, item, category, color,
  description, location, report_date, status, is_demo
)
VALUES
  (
    '20000000-0000-4000-8000-000000000001',
    'STAGE-READ-OWNER-001',
    'lost',
    '10000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000010',
    'Synthetic backpack',
    'Bags',
    'Blue',
    'Synthetic report for authorized owner read testing only.',
    'Synthetic test location',
    DATE '2026-01-01',
    'Submitted',
    false
  ),
  (
    '20000000-0000-4000-8000-000000000002',
    'STAGE-READ-OTHER-001',
    'lost',
    '10000000-0000-4000-8000-000000000002',
    '10000000-0000-4000-8000-000000000010',
    'Synthetic camera',
    'Electronics',
    'Black',
    'Synthetic report that must remain hidden from the first user.',
    'Synthetic test location',
    DATE '2026-01-02',
    'Submitted',
    false
  );

COMMIT;
