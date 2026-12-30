import 'server-only';

export type FirmAuditEntry = {
  orgId: string;
  actorId: string | null;
  entityType: string;
  entityId?: string | null;
  action: string;
  metadata?: Record<string, unknown>;
};

const REDACTED_KEYS = new Set([
  'password',
  'token',
  'token_hash',
  'secret',
  'prompt',
  'generated_draft',
  'content',
]);

function sanitizeAuditMetadata(input?: Record<string, unknown>): Record<string, unknown> {
  if (!input || typeof input !== 'object') return {};
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (REDACTED_KEYS.has(key.toLowerCase())) continue;
    if (value === undefined) continue;
    result[key] = value;
  }
  return result;
}

/**
 * Append an immutable audit log record server-side.
 * Fails open with structured warning if the audit table is unavailable pre-migration.
 */
export async function recordFirmAuditLog(db: any, entry: FirmAuditEntry): Promise<void> {
  try {
    const { error } = await db.from('firm_audit_logs').insert({
      org_id: entry.orgId,
      actor_id: entry.actorId,
      entity_type: entry.entityType,
      entity_id: entry.entityId ?? null,
      action: entry.action,
      metadata: sanitizeAuditMetadata(entry.metadata),
      created_at: new Date().toISOString(),
    });
    if (error) {
      const msg = String(error.message || '');
      if (msg.includes('firm_audit_logs') || error.code === '42P01') {
        console.warn('[firm/audit] Audit log table unavailable; skipped', {
          orgId: entry.orgId,
          action: entry.action,
        });
        return;
      }
      console.error('[firm/audit] Failed to write audit log', {
        orgId: entry.orgId,
        action: entry.action,
        error: msg,
      });
    }
  } catch (error) {
    console.error('[firm/audit] Unexpected audit error', {
      orgId: entry.orgId,
      action: entry.action,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}
