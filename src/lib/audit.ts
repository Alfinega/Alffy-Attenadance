import type { Db } from './db'

/** Writes to the activity log shared with the biodata system. The database refuses to change or delete entries. */
export async function audit(db: Db, actor: { id: string | null; email: string } | null, action: string, detail = '', extra: { studentId?: number; changes?: unknown } = {}) {
  await db.query('insert into public.audit_log (actor_id, actor_email, action, detail, student_id, changes) values ($1,$2,$3,$4,$5,$6)',
    [actor?.id ?? null, actor?.email ?? null, `attendance.${action}`, detail, extra.studentId ?? null, extra.changes ? JSON.stringify(extra.changes) : null])
}
