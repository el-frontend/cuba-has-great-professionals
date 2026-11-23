export type AuditEvent = {
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  at: string;
};

export function auditStatement(db: D1Database, event: AuditEvent): D1PreparedStatement {
  return db.prepare(`
    INSERT INTO audit_event (id, actor_id, action, entity_type, entity_id, at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).bind(crypto.randomUUID(), event.actorId, event.action, event.entityType, event.entityId, event.at);
}
