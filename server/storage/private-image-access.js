/**
 * Authorization policy for the future private storage adapter. The current
 * local uploads directory is intentionally not migrated or moved by this code.
 */
export function canAccessPrivateReportImage({ user, report, grant, now = new Date() }) {
  if (!user || !report) return false;
  if (user.role === 'admin') return true;
  if (user.role === 'staff' && report.orgId && user.orgId === report.orgId) return true;
  if (user.id === report.ownerId) return true;
  return Boolean(
    grant
    && grant.reportId === report.id
    && grant.userId === user.id
    && new Date(grant.expiresAt) > now
    && grant.revokedAt == null,
  );
}

export class PrivateImageStorage {
  async createSignedReadUrl() {
    throw new Error('Private image storage is not configured. Keep local uploads in place until a reviewed storage migration is approved.');
  }
}
