-- Completes the server-side runtime model. REVIEW ONLY: do not apply this
-- migration until a disposable staging database and a non-owner runtime login
-- have been separately approved.
--
-- SECURITY DEFINER routines are intentionally narrow: they cover only
-- unauthenticated sign-in/signup/reset/OAuth exchanges and atomic claim review.
-- They must be owned by the trusted migration owner, never owntrace_runtime.

BEGIN;

-- SECURITY DEFINER helper functions need their migration-owner privileges to
-- resolve the verified user identity without recursive RLS policy evaluation.
-- The Express runtime is not the table owner and has no BYPASSRLS capability.
ALTER TABLE owntrace.organizations NO FORCE ROW LEVEL SECURITY;
ALTER TABLE owntrace.users NO FORCE ROW LEVEL SECURITY;
ALTER TABLE owntrace.memberships NO FORCE ROW LEVEL SECURITY;
ALTER TABLE owntrace.assets NO FORCE ROW LEVEL SECURITY;
ALTER TABLE owntrace.reports NO FORCE ROW LEVEL SECURITY;
ALTER TABLE owntrace.report_images NO FORCE ROW LEVEL SECURITY;
ALTER TABLE owntrace.image_disclosure_grants NO FORCE ROW LEVEL SECURITY;
ALTER TABLE owntrace.match_candidates NO FORCE ROW LEVEL SECURITY;
ALTER TABLE owntrace.claims NO FORCE ROW LEVEL SECURITY;
ALTER TABLE owntrace.notifications NO FORCE ROW LEVEL SECURITY;
ALTER TABLE owntrace.handover_records NO FORCE ROW LEVEL SECURITY;
ALTER TABLE owntrace.audit_logs NO FORCE ROW LEVEL SECURITY;
ALTER TABLE owntrace.password_resets NO FORCE ROW LEVEL SECURITY;
ALTER TABLE owntrace.oauth_exchanges NO FORCE ROW LEVEL SECURITY;
ALTER TABLE owntrace.import_runs NO FORCE ROW LEVEL SECURITY;
ALTER TABLE owntrace.legacy_id_map NO FORCE ROW LEVEL SECURITY;
ALTER TABLE owntrace.import_row_results NO FORCE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION owntrace.context_user_id()
RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.user_id', true), '')::uuid
$$;

CREATE OR REPLACE FUNCTION owntrace.is_platform_admin()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = owntrace, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM users WHERE id = owntrace.context_user_id() AND role = 'admin')
$$;

CREATE OR REPLACE FUNCTION owntrace.is_organization_staff(target_organization uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = owntrace, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1
    FROM users u
    JOIN memberships m ON m.user_id = u.id
    WHERE u.id = owntrace.context_user_id()
      AND u.role = 'staff'
      AND m.role = 'staff'
      AND m.organization_id = target_organization
  )
$$;

CREATE OR REPLACE FUNCTION owntrace.auth_user_by_database_id(p_user_id uuid)
RETURNS TABLE (
  id text,
  database_id uuid,
  name text,
  email text,
  password_hash text,
  role text,
  organization_id text,
  organization_database_id uuid,
  google_sub text,
  token_version integer
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = owntrace, pg_temp AS $$
  SELECT
    COALESCE(u.legacy_id, u.id::text),
    u.id,
    u.name,
    u.email,
    u.password_hash,
    u.role,
    COALESCE(o.legacy_id, m.organization_id::text),
    m.organization_id,
    u.google_sub,
    u.token_version
  FROM users u
  LEFT JOIN LATERAL (
    SELECT m2.organization_id
    FROM memberships m2
    WHERE m2.user_id = u.id AND m2.role = 'staff'
    ORDER BY m2.created_at
    LIMIT 1
  ) m ON true
  LEFT JOIN organizations o ON o.id = m.organization_id
  WHERE u.id = p_user_id
$$;

CREATE OR REPLACE FUNCTION owntrace.auth_session_user(p_external_id text, p_token_version integer)
RETURNS TABLE (
  id text,
  database_id uuid,
  name text,
  email text,
  password_hash text,
  role text,
  organization_id text,
  organization_database_id uuid,
  google_sub text,
  token_version integer
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = owntrace, pg_temp AS $$
  SELECT *
  FROM owntrace.auth_user_by_database_id((
    SELECT u.id
    FROM users u
    WHERE COALESCE(u.legacy_id, u.id::text) = p_external_id
      AND u.token_version = p_token_version
    LIMIT 1
  ))
$$;

CREATE OR REPLACE FUNCTION owntrace.auth_user_by_email(p_email text)
RETURNS TABLE (
  id text,
  database_id uuid,
  name text,
  email text,
  password_hash text,
  role text,
  organization_id text,
  organization_database_id uuid,
  google_sub text,
  token_version integer
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = owntrace, pg_temp AS $$
  SELECT * FROM owntrace.auth_user_by_database_id((
    SELECT u.id FROM users u WHERE lower(u.email) = lower(p_email) LIMIT 1
  ))
$$;

CREATE OR REPLACE FUNCTION owntrace.auth_user_by_google_sub(p_google_sub text)
RETURNS TABLE (
  id text,
  database_id uuid,
  name text,
  email text,
  password_hash text,
  role text,
  organization_id text,
  organization_database_id uuid,
  google_sub text,
  token_version integer
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = owntrace, pg_temp AS $$
  SELECT * FROM owntrace.auth_user_by_database_id((
    SELECT u.id FROM users u WHERE u.google_sub = p_google_sub LIMIT 1
  ))
$$;

CREATE OR REPLACE FUNCTION owntrace.auth_signup(p_name text, p_email text, p_password_hash text)
RETURNS TABLE (
  id text,
  database_id uuid,
  name text,
  email text,
  password_hash text,
  role text,
  organization_id text,
  organization_database_id uuid,
  google_sub text,
  token_version integer
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = owntrace, pg_temp AS $$
DECLARE new_user_id uuid;
BEGIN
  INSERT INTO users (name, email, password_hash, role)
  VALUES (p_name, lower(p_email), p_password_hash, 'user')
  RETURNING users.id INTO new_user_id;
  RETURN QUERY SELECT * FROM owntrace.auth_user_by_database_id(new_user_id);
END
$$;

CREATE OR REPLACE FUNCTION owntrace.auth_google_signup(p_name text, p_email text, p_google_sub text)
RETURNS TABLE (
  id text,
  database_id uuid,
  name text,
  email text,
  password_hash text,
  role text,
  organization_id text,
  organization_database_id uuid,
  google_sub text,
  token_version integer
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = owntrace, pg_temp AS $$
DECLARE new_user_id uuid;
BEGIN
  INSERT INTO users (name, email, google_sub, role)
  VALUES (p_name, lower(p_email), p_google_sub, 'user')
  RETURNING users.id INTO new_user_id;
  RETURN QUERY SELECT * FROM owntrace.auth_user_by_database_id(new_user_id);
END
$$;

CREATE OR REPLACE FUNCTION owntrace.auth_link_google(p_user_id uuid, p_email text, p_google_sub text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = owntrace, pg_temp AS $$
DECLARE external_id text;
BEGIN
  IF owntrace.context_user_id() IS DISTINCT FROM p_user_id THEN
    RETURN false;
  END IF;
  UPDATE users
  SET google_sub = p_google_sub
  WHERE id = p_user_id AND lower(email) = lower(p_email)
  RETURNING COALESCE(legacy_id, id::text) INTO external_id;
  IF external_id IS NULL THEN RETURN false; END IF;
  INSERT INTO audit_logs (actor_id, action, record_type, record_legacy_id)
  VALUES (p_user_id, 'account.google_linked', 'user', external_id);
  RETURN true;
END
$$;

CREATE OR REPLACE FUNCTION owntrace.auth_change_password(p_user_id uuid, p_password_hash text)
RETURNS TABLE (
  id text,
  database_id uuid,
  name text,
  email text,
  password_hash text,
  role text,
  organization_id text,
  organization_database_id uuid,
  google_sub text,
  token_version integer
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = owntrace, pg_temp AS $$
DECLARE external_id text;
BEGIN
  IF owntrace.context_user_id() IS DISTINCT FROM p_user_id THEN RETURN; END IF;
  UPDATE users
  SET password_hash = p_password_hash, token_version = token_version + 1
  WHERE id = p_user_id
  RETURNING COALESCE(legacy_id, id::text) INTO external_id;
  IF external_id IS NULL THEN RETURN; END IF;
  DELETE FROM password_resets WHERE user_id = p_user_id;
  INSERT INTO audit_logs (actor_id, action, record_type, record_legacy_id)
  VALUES (p_user_id, 'account.password_changed', 'user', external_id);
  RETURN QUERY SELECT * FROM owntrace.auth_user_by_database_id(p_user_id);
END
$$;

CREATE OR REPLACE FUNCTION owntrace.auth_consume_password_reset(p_token_hash text, p_password_hash text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = owntrace, pg_temp AS $$
DECLARE reset_user_id uuid; external_id text;
BEGIN
  DELETE FROM password_resets
  WHERE token_hash = p_token_hash AND consumed_at IS NULL AND expires_at > now()
  RETURNING user_id INTO reset_user_id;
  IF reset_user_id IS NULL THEN RETURN false; END IF;
  UPDATE users
  SET password_hash = p_password_hash, token_version = token_version + 1
  WHERE id = reset_user_id
  RETURNING COALESCE(legacy_id, id::text) INTO external_id;
  DELETE FROM password_resets WHERE user_id = reset_user_id;
  INSERT INTO audit_logs (actor_id, action, record_type, record_legacy_id)
  VALUES (reset_user_id, 'account.password_reset', 'user', external_id);
  RETURN true;
END
$$;

CREATE OR REPLACE FUNCTION owntrace.auth_create_oauth_exchange(
  p_code_hash text, p_user_id uuid, p_flow text, p_google_sub text, p_expires_at timestamptz, p_return_to text
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = owntrace, pg_temp AS $$
BEGIN
  IF p_flow NOT IN ('signin', 'link') OR p_return_to !~ '^/[^/\\]' THEN
    RAISE EXCEPTION 'invalid OAuth exchange data';
  END IF;
  INSERT INTO oauth_exchanges (code_hash, user_id, flow, google_sub, expires_at, return_to)
  VALUES (p_code_hash, p_user_id, p_flow, p_google_sub, p_expires_at, p_return_to);
END
$$;

CREATE OR REPLACE FUNCTION owntrace.auth_consume_oauth_exchange(p_code_hash text, p_expected_user_id uuid DEFAULT NULL)
RETURNS TABLE (
  requires_authentication boolean,
  flow text,
  google_sub text,
  return_to text,
  id text,
  database_id uuid,
  name text,
  email text,
  password_hash text,
  role text,
  organization_id text,
  organization_database_id uuid,
  google_sub_user text,
  token_version integer
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = owntrace, pg_temp AS $$
DECLARE exchange oauth_exchanges%ROWTYPE;
BEGIN
  SELECT * INTO exchange
  FROM oauth_exchanges
  WHERE code_hash = p_code_hash AND consumed_at IS NULL AND expires_at > now()
  FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  IF exchange.flow = 'link' AND (p_expected_user_id IS NULL OR p_expected_user_id <> exchange.user_id) THEN
    RETURN QUERY SELECT true, NULL::text, NULL::text, NULL::text, NULL::text, NULL::uuid, NULL::text, NULL::text, NULL::text, NULL::text, NULL::text, NULL::uuid, NULL::text, NULL::integer;
    RETURN;
  END IF;
  DELETE FROM oauth_exchanges WHERE code_hash = p_code_hash;
  RETURN QUERY
  SELECT false, exchange.flow, exchange.google_sub, exchange.return_to,
    user_row.id, user_row.database_id, user_row.name, user_row.email, user_row.password_hash, user_row.role,
    user_row.organization_id, user_row.organization_database_id, user_row.google_sub, user_row.token_version
  FROM owntrace.auth_user_by_database_id(exchange.user_id) user_row;
END
$$;

CREATE OR REPLACE FUNCTION owntrace.review_claim(p_claim_id uuid, p_status text)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = owntrace, pg_temp AS $$
DECLARE claim_row claims%ROWTYPE; found_org uuid; lost_external text; claim_external text;
BEGIN
  SELECT c.*, f.organization_id INTO claim_row, found_org
  FROM claims c JOIN reports f ON f.id = c.found_report_id
  WHERE c.id = p_claim_id FOR UPDATE OF c;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF NOT (owntrace.is_platform_admin() OR owntrace.is_organization_staff(found_org)) THEN RETURN NULL; END IF;
  IF NOT (
    (claim_row.status = 'Pending human review' AND p_status IN ('Additional Evidence Requested', 'Approved for Collection', 'Rejected', 'Disputed'))
    OR (claim_row.status = 'Additional Evidence Requested' AND p_status IN ('Approved for Collection', 'Rejected', 'Disputed'))
  ) THEN
    RAISE EXCEPTION 'invalid ownership claim state transition' USING ERRCODE = 'P0001';
  END IF;
  UPDATE claims SET status = p_status, reviewer_id = owntrace.context_user_id(), reviewed_at = now() WHERE id = p_claim_id;
  UPDATE reports SET status = CASE p_status
    WHEN 'Additional Evidence Requested' THEN 'Verification Required'
    WHEN 'Approved for Collection' THEN 'Approved for Collection'
    WHEN 'Rejected' THEN 'Rejected'
    ELSE 'Disputed'
  END WHERE id = claim_row.lost_report_id;
  SELECT COALESCE(legacy_id, id::text) INTO lost_external FROM reports WHERE id = claim_row.lost_report_id;
  SELECT COALESCE(legacy_id, id::text) INTO claim_external FROM claims WHERE id = p_claim_id;
  INSERT INTO notifications (user_id, title, body)
  VALUES (claim_row.user_id, 'Your ownership claim was reviewed', 'The review status is: ' || p_status || '.');
  INSERT INTO audit_logs (actor_id, action, record_type, record_legacy_id, claim_id, report_id, metadata)
  VALUES (owntrace.context_user_id(), 'claim.reviewed', 'claim', claim_external, p_claim_id, claim_row.lost_report_id, jsonb_build_object('status', p_status, 'lostReport', lost_external));
  RETURN p_claim_id;
END
$$;

CREATE OR REPLACE FUNCTION owntrace.set_report_updated_at()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS reports_set_updated_at ON owntrace.reports;
CREATE TRIGGER reports_set_updated_at
BEFORE UPDATE ON owntrace.reports
FOR EACH ROW EXECUTE FUNCTION owntrace.set_report_updated_at();

-- Migration metadata belongs to the migration owner. The runtime role neither
-- reads nor alters it, even if it was granted broad table privileges by 0001.
REVOKE ALL ON owntrace.schema_migrations FROM owntrace_runtime;

-- Users may only see public demo found reports in addition to their own work.
DROP POLICY IF EXISTS reports_read_scoped ON owntrace.reports;
CREATE POLICY reports_read_scoped ON owntrace.reports
  FOR SELECT USING (
    owner_id = owntrace.context_user_id()
    OR owntrace.is_platform_admin()
    OR owntrace.is_organization_staff(organization_id)
    OR (is_demo AND type = 'found')
  );
DROP POLICY IF EXISTS reports_create_owner ON owntrace.reports;
CREATE POLICY reports_create_owner ON owntrace.reports
  FOR INSERT WITH CHECK (
    owntrace.is_platform_admin()
    OR (owner_id = owntrace.context_user_id() AND (organization_id IS NULL OR owntrace.is_organization_staff(organization_id)))
  );
DROP POLICY IF EXISTS claims_create_owner ON owntrace.claims;
CREATE POLICY claims_create_owner ON owntrace.claims
  FOR INSERT WITH CHECK (
    user_id = owntrace.context_user_id()
    AND EXISTS (SELECT 1 FROM owntrace.reports l WHERE l.id = lost_report_id AND l.owner_id = owntrace.context_user_id())
    AND EXISTS (SELECT 1 FROM owntrace.reports f WHERE f.id = found_report_id AND f.type = 'found' AND (f.is_demo OR owntrace.is_platform_admin() OR owntrace.is_organization_staff(f.organization_id)))
  );
CREATE POLICY notifications_staff_create ON owntrace.notifications
  FOR INSERT WITH CHECK (
    owntrace.is_platform_admin()
    OR EXISTS (
      SELECT 1 FROM owntrace.reports r
      WHERE r.owner_id = notifications.user_id AND owntrace.is_organization_staff(r.organization_id)
    )
  );

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA owntrace FROM PUBLIC;
GRANT EXECUTE ON FUNCTION owntrace.context_user_id() TO owntrace_runtime;
GRANT EXECUTE ON FUNCTION owntrace.is_platform_admin() TO owntrace_runtime;
GRANT EXECUTE ON FUNCTION owntrace.is_organization_staff(uuid) TO owntrace_runtime;
GRANT EXECUTE ON FUNCTION owntrace.auth_user_by_database_id(uuid) TO owntrace_runtime;
GRANT EXECUTE ON FUNCTION owntrace.auth_session_user(text, integer) TO owntrace_runtime;
GRANT EXECUTE ON FUNCTION owntrace.auth_user_by_email(text) TO owntrace_runtime;
GRANT EXECUTE ON FUNCTION owntrace.auth_user_by_google_sub(text) TO owntrace_runtime;
GRANT EXECUTE ON FUNCTION owntrace.auth_signup(text, text, text) TO owntrace_runtime;
GRANT EXECUTE ON FUNCTION owntrace.auth_google_signup(text, text, text) TO owntrace_runtime;
GRANT EXECUTE ON FUNCTION owntrace.auth_link_google(uuid, text, text) TO owntrace_runtime;
GRANT EXECUTE ON FUNCTION owntrace.auth_change_password(uuid, text) TO owntrace_runtime;
GRANT EXECUTE ON FUNCTION owntrace.auth_consume_password_reset(text, text) TO owntrace_runtime;
GRANT EXECUTE ON FUNCTION owntrace.auth_create_oauth_exchange(text, uuid, text, text, timestamptz, text) TO owntrace_runtime;
GRANT EXECUTE ON FUNCTION owntrace.auth_consume_oauth_exchange(text, uuid) TO owntrace_runtime;
GRANT EXECUTE ON FUNCTION owntrace.review_claim(uuid, text) TO owntrace_runtime;

INSERT INTO owntrace.schema_migrations (version, checksum)
VALUES ('0003_runtime_auth_and_policy_hardening', 'review-before-apply')
ON CONFLICT (version) DO NOTHING;

COMMIT;
