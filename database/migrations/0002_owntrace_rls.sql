-- Defense-in-depth RLS for the server-only owntrace_runtime role.
-- The Express adapter must call PostgresRepository.withUserTransaction() for
-- every user-scoped operation so app.* settings are SET LOCAL to that request.

BEGIN;

CREATE OR REPLACE FUNCTION owntrace.context_user_id()
RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.user_id', true), '')::uuid
$$;
CREATE OR REPLACE FUNCTION owntrace.context_user_role()
RETURNS text LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.user_role', true), '')
$$;
CREATE OR REPLACE FUNCTION owntrace.context_organization_id()
RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.organization_id', true), '')::uuid
$$;
CREATE OR REPLACE FUNCTION owntrace.is_platform_admin()
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT owntrace.context_user_role() = 'admin'
$$;
CREATE OR REPLACE FUNCTION owntrace.is_organization_staff(target_organization uuid)
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT owntrace.context_user_role() = 'staff'
     AND owntrace.context_organization_id() = target_organization
$$;

ALTER TABLE owntrace.organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE owntrace.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE owntrace.memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE owntrace.assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE owntrace.reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE owntrace.report_images ENABLE ROW LEVEL SECURITY;
ALTER TABLE owntrace.image_disclosure_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE owntrace.match_candidates ENABLE ROW LEVEL SECURITY;
ALTER TABLE owntrace.claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE owntrace.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE owntrace.handover_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE owntrace.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE owntrace.password_resets ENABLE ROW LEVEL SECURITY;
ALTER TABLE owntrace.oauth_exchanges ENABLE ROW LEVEL SECURITY;
ALTER TABLE owntrace.import_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE owntrace.legacy_id_map ENABLE ROW LEVEL SECURITY;
ALTER TABLE owntrace.import_row_results ENABLE ROW LEVEL SECURITY;

CREATE POLICY organizations_scoped ON owntrace.organizations
  FOR SELECT USING (owntrace.is_platform_admin() OR owntrace.is_organization_staff(id));
CREATE POLICY organizations_admin_write ON owntrace.organizations
  FOR ALL USING (owntrace.is_platform_admin()) WITH CHECK (owntrace.is_platform_admin());

CREATE POLICY users_self_or_admin ON owntrace.users
  FOR SELECT USING (id = owntrace.context_user_id() OR owntrace.is_platform_admin());
CREATE POLICY users_admin_write ON owntrace.users
  FOR ALL USING (owntrace.is_platform_admin()) WITH CHECK (owntrace.is_platform_admin());

CREATE POLICY memberships_member_or_admin ON owntrace.memberships
  FOR SELECT USING (user_id = owntrace.context_user_id() OR owntrace.is_platform_admin());
CREATE POLICY memberships_admin_write ON owntrace.memberships
  FOR ALL USING (owntrace.is_platform_admin()) WITH CHECK (owntrace.is_platform_admin());

CREATE POLICY assets_owner_or_admin ON owntrace.assets
  FOR ALL USING (owner_id = owntrace.context_user_id() OR owntrace.is_platform_admin())
  WITH CHECK (owner_id = owntrace.context_user_id() OR owntrace.is_platform_admin());

CREATE POLICY reports_read_scoped ON owntrace.reports
  FOR SELECT USING (
    owner_id = owntrace.context_user_id()
    OR owntrace.is_platform_admin()
    OR owntrace.is_organization_staff(organization_id)
  );
CREATE POLICY reports_create_owner ON owntrace.reports
  FOR INSERT WITH CHECK (owner_id = owntrace.context_user_id() OR owntrace.is_platform_admin());
CREATE POLICY reports_update_scoped ON owntrace.reports
  FOR UPDATE USING (
    owner_id = owntrace.context_user_id()
    OR owntrace.is_platform_admin()
    OR owntrace.is_organization_staff(organization_id)
  ) WITH CHECK (
    owner_id = owntrace.context_user_id()
    OR owntrace.is_platform_admin()
    OR owntrace.is_organization_staff(organization_id)
  );

CREATE POLICY report_images_scoped ON owntrace.report_images
  FOR SELECT USING (
    owntrace.is_platform_admin()
    OR EXISTS (SELECT 1 FROM owntrace.reports r WHERE r.id = report_id AND (r.owner_id = owntrace.context_user_id() OR owntrace.is_organization_staff(r.organization_id)))
    OR EXISTS (SELECT 1 FROM owntrace.image_disclosure_grants g WHERE g.report_image_id = id AND g.user_id = owntrace.context_user_id() AND g.revoked_at IS NULL AND g.expires_at > now())
  );
CREATE POLICY report_images_staff_write ON owntrace.report_images
  FOR ALL USING (
    owntrace.is_platform_admin()
    OR EXISTS (SELECT 1 FROM owntrace.reports r WHERE r.id = report_id AND owntrace.is_organization_staff(r.organization_id))
  ) WITH CHECK (
    owntrace.is_platform_admin()
    OR EXISTS (SELECT 1 FROM owntrace.reports r WHERE r.id = report_id AND owntrace.is_organization_staff(r.organization_id))
  );

CREATE POLICY image_grants_scoped ON owntrace.image_disclosure_grants
  FOR SELECT USING (user_id = owntrace.context_user_id() OR owntrace.is_platform_admin());
CREATE POLICY image_grants_staff_write ON owntrace.image_disclosure_grants
  FOR ALL USING (
    owntrace.is_platform_admin()
    OR (granted_by = owntrace.context_user_id() AND EXISTS (
      SELECT 1 FROM owntrace.report_images i
      JOIN owntrace.reports r ON r.id = i.report_id
      WHERE i.id = report_image_id AND owntrace.is_organization_staff(r.organization_id)
    ))
  ) WITH CHECK (
    owntrace.is_platform_admin()
    OR (granted_by = owntrace.context_user_id() AND EXISTS (
      SELECT 1 FROM owntrace.report_images i
      JOIN owntrace.reports r ON r.id = i.report_id
      WHERE i.id = report_image_id AND owntrace.is_organization_staff(r.organization_id)
    ))
  );

CREATE POLICY matches_scoped ON owntrace.match_candidates
  FOR SELECT USING (
    owntrace.is_platform_admin()
    OR EXISTS (SELECT 1 FROM owntrace.reports r WHERE r.id = lost_report_id AND r.owner_id = owntrace.context_user_id())
    OR EXISTS (SELECT 1 FROM owntrace.reports r WHERE r.id = found_report_id AND owntrace.is_organization_staff(r.organization_id))
  );

CREATE POLICY claims_scoped ON owntrace.claims
  FOR SELECT USING (
    user_id = owntrace.context_user_id()
    OR owntrace.is_platform_admin()
    OR EXISTS (SELECT 1 FROM owntrace.reports r WHERE r.id = found_report_id AND owntrace.is_organization_staff(r.organization_id))
  );
CREATE POLICY claims_create_owner ON owntrace.claims
  FOR INSERT WITH CHECK (user_id = owntrace.context_user_id());
CREATE POLICY claims_review_scoped ON owntrace.claims
  FOR UPDATE USING (
    owntrace.is_platform_admin()
    OR EXISTS (SELECT 1 FROM owntrace.reports r WHERE r.id = found_report_id AND owntrace.is_organization_staff(r.organization_id))
  ) WITH CHECK (
    owntrace.is_platform_admin()
    OR EXISTS (SELECT 1 FROM owntrace.reports r WHERE r.id = found_report_id AND owntrace.is_organization_staff(r.organization_id))
  );

CREATE POLICY notifications_owner ON owntrace.notifications
  FOR ALL USING (user_id = owntrace.context_user_id() OR owntrace.is_platform_admin())
  WITH CHECK (user_id = owntrace.context_user_id() OR owntrace.is_platform_admin());

CREATE POLICY handovers_scoped ON owntrace.handover_records
  FOR ALL USING (
    owntrace.is_platform_admin()
    OR EXISTS (SELECT 1 FROM owntrace.reports r WHERE r.id = report_id AND owntrace.is_organization_staff(r.organization_id))
  ) WITH CHECK (
    owntrace.is_platform_admin()
    OR EXISTS (SELECT 1 FROM owntrace.reports r WHERE r.id = report_id AND owntrace.is_organization_staff(r.organization_id))
  );

CREATE POLICY audits_scoped ON owntrace.audit_logs
  FOR SELECT USING (
    owntrace.is_platform_admin()
    OR owntrace.is_organization_staff(organization_id)
    OR EXISTS (SELECT 1 FROM owntrace.reports r WHERE r.id = report_id AND owntrace.is_organization_staff(r.organization_id))
  );
CREATE POLICY audits_insert_actor ON owntrace.audit_logs
  FOR INSERT WITH CHECK (actor_id = owntrace.context_user_id() OR owntrace.is_platform_admin());

-- These operational/security tables are deliberately inaccessible to ordinary
-- request contexts. A future narrow server workflow may add audited policies.
CREATE POLICY password_resets_admin_only ON owntrace.password_resets
  FOR ALL USING (owntrace.is_platform_admin()) WITH CHECK (owntrace.is_platform_admin());
CREATE POLICY oauth_exchanges_self_only ON owntrace.oauth_exchanges
  FOR ALL USING (user_id = owntrace.context_user_id() OR owntrace.is_platform_admin())
  WITH CHECK (user_id = owntrace.context_user_id() OR owntrace.is_platform_admin());
CREATE POLICY import_runs_admin_only ON owntrace.import_runs
  FOR ALL USING (owntrace.is_platform_admin()) WITH CHECK (owntrace.is_platform_admin());
CREATE POLICY legacy_id_map_admin_only ON owntrace.legacy_id_map
  FOR ALL USING (owntrace.is_platform_admin()) WITH CHECK (owntrace.is_platform_admin());
CREATE POLICY import_row_results_admin_only ON owntrace.import_row_results
  FOR ALL USING (owntrace.is_platform_admin()) WITH CHECK (owntrace.is_platform_admin());

-- The frontend does not query application tables directly.
REVOKE ALL ON ALL TABLES IN SCHEMA owntrace FROM anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA owntrace FROM anon, authenticated;

INSERT INTO owntrace.schema_migrations (version, checksum)
VALUES ('0002_owntrace_rls', 'review-before-apply')
ON CONFLICT (version) DO NOTHING;

COMMIT;
