/**
 * Shared Audit Logging Helper
 * Writes audit trails to the audit_logs table.
 */
export async function recordAuditLog(
  clientOrPool,
  { userId, action, entityName, entityId, oldValues = null, newValues = null }
) {
  const query = `
    INSERT INTO audit_logs (
      user_id, action, entity_name, entity_id, old_values_json, new_values_json
    )
    VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb)
    RETURNING audit_id;
  `;

  const result = await clientOrPool.query(query, [
    userId,
    action,
    entityName,
    entityId !== undefined && entityId !== null ? String(entityId) : null,
    oldValues ? JSON.stringify(oldValues) : null,
    newValues ? JSON.stringify(newValues) : null,
  ]);

  return result.rows[0];
}
