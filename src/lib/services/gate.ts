import { createHash } from 'node:crypto'
import { can, className } from '../access'
import { audit } from '../audit'
import { dutiesOf, type Actor } from '../auth'
import { one, pool, rows, tx, UserError, type Db } from '../db'
import { firstMessage, gateBatch, gateItem } from '../schemas'
import type { Rules } from '../settings'
import { addDays, dayOf } from '../time'
import { z } from 'zod'

export type Roster = { id: number; name: string; cls: string; no: string | null; code: string | null; boarder: boolean }[]
export type GateSnapshot = {
  now: number; day: string; me: { id: string; name: string }; rosterId: string; roster: Roster | null
  here: [student: number, firstIn: number | null, lastOut: number | null][]; excused: number[]
  rules: { late_after: string; leave_from: string; early_leave_approver: boolean }
}

/** What a gate device needs to work alone. The learner list is sent only when it changed, to spare the network. */
export async function gateSnapshot(db: Db, actor: Actor, rules: Rules, have: string | null): Promise<GateSnapshot> {
  const now = Date.now(), day = dayOf(now)
  const roster = (await rows<{ id: number; name: string; level: string; stream: string; no: string | null; code: string | null; boarder: boolean }>(db,
    `select s.id, s.name, c.level, c.stream, s.admission_no as no, k.code, coalesce(s.residence, '') ilike 'board%' boarder
     from public.students s join public.enrolments e on e.student_id = s.id and e.academic_year = $1 join public.classes c on c.id = e.class_id
     left join attendance.card k on k.student_id = s.id and k.stopped_at is null where s.status = 'active' order by lower(s.name), s.id`, [Number(day.slice(0, 4))]))
    .map(({ level, stream, ...s }) => ({ ...s, cls: className({ level, stream }) }))
  const rosterId = createHash('sha256').update(JSON.stringify(roster)).digest('base64url').slice(0, 16)
  const here = await rows<{ student_id: number; i: Date | null; li: Date | null; o: Date | null }>(db,
    `select m.student_id, min(at) filter (where direction = 'in') i, max(at) filter (where direction = 'in') li, max(at) filter (where direction = 'out') o
     from attendance.movement m where day = $1 and not exists (select 1 from attendance.movement_undo u where u.movement_id = m.id) group by 1`, [day])
  const excused = await rows<{ student_id: number }>(db, 'select distinct student_id from attendance.excuse where $1 between from_day and to_day and withdrawn_at is null', [day])
  return {
    now, day, me: { id: actor.id, name: actor.name }, rosterId, roster: have === rosterId ? null : roster,
    here: here.map((h) => [h.student_id, h.i?.getTime() ?? null, h.o && (!h.li || h.o > h.li) ? h.o.getTime() : null]), excused: excused.map((e) => e.student_id),
    rules: { late_after: rules.late_after, leave_from: rules.leave_from, early_leave_approver: rules.early_leave_approver },
  }
}

export type Receipt = { id: string; ok: boolean; error?: string }
const OLDEST_DAYS = 14

/**
 * Takes marks from a device. Each one is answered by its id, and the device forgets a mark only after that answer.
 * The id is the key, so a mark sent twice, because the first answer got lost, is stored once.
 */
export async function receive(actor: Actor, body: unknown): Promise<Receipt[]> {
  const { device, items } = gateBatch.parse(body), out: Receipt[] = []
  for (const raw of items) {
    const id = String((raw as { id?: unknown })?.id ?? '')
    try {
      const item = gateItem.parse(raw)
      // A card scan is a single insert, so it needs no transaction around it. The rest are several changes that must happen together.
      await (item.type === 'mark' ? store(pool(), actor, device, item) : tx((db) => store(db, actor, device, item)))
      out.push({ id, ok: true })
    } catch (e) {
      if (e instanceof UserError) out.push({ id, ok: false, error: e.message })
      else if (e instanceof z.ZodError) out.push({ id, ok: false, error: firstMessage(e) })
      // The database turned this one mark down. Say so, or one bad mark would hold up every mark behind it for ever.
      else if (/^2[23]/.test(String((e as { code?: string }).code))) { console.error(e); out.push({ id, ok: false, error: 'This mark can’t be stored. Note it down and tell the digital manager.' }) }
      else throw e // the database is unwell: answer nothing, so the device keeps everything and tries again
    }
  }
  return out
}

async function store(db: Db, actor: Actor, device: string, item: z.output<typeof gateItem>) {
  const now = Date.now(), at = new Date(Math.min(Date.parse(item.at), now)), day = dayOf(at)
  if (day < addDays(dayOf(now), -OLDEST_DAYS)) throw new UserError(`This is more than ${OLDEST_DAYS} days old. Correct the day on the learner’s page instead.`)

  if (item.type === 'roll') {
    if (item.taken_by !== actor.id) throw new UserError('The person who called this roll must sign in to send it.')
    const year = Number(day.slice(0, 4))
    const own = await one(db, 'select 1 from public.teaching where user_id = $1 and class_id = $2 and academic_year = $3 and subject_id is null', [actor.id, item.class_id, year])
    if (!own && !can(actor, 'excuseAll')) throw new UserError('You’re not the class teacher of this class.')
    if (new Set(item.marks.map((m) => m.student_id)).size !== item.marks.length) throw new UserError('A learner is in this roll twice.')
    const added = await one(db, `insert into attendance.roll_call (id, class_id, day, scope, at, taken_by) values ($1,$2,$3,$4,$5,$6) on conflict (id) do nothing returning id`,
      [item.id, item.class_id, day, item.scope, at, actor.id])
    if (!added) return
    const stored = await db.query(`insert into attendance.movement (id, student_id, day, direction, at, source, late, roll_call_id, taken_by, sent_by, device)
      select m.id, m.student_id, $2, 'in', $3, 'roll_call', m.late, $1, $4, $4, $5
      from unnest($6::uuid[], $7::int[], $8::boolean[]) m(id, student_id, late) join public.enrolments e on e.student_id = m.student_id and e.academic_year = $9 and e.class_id = $10`,
      [item.id, day, at, actor.id, device, item.marks.map((m) => m.id), item.marks.map((m) => m.student_id), item.marks.map((m) => m.late), year, item.class_id])
    if (stored.rowCount !== item.marks.length) throw new UserError('Someone in this roll has moved class. Refresh and call it again.')
    return
  }

  if (!can(actor, 'gate')) throw new UserError('Your account isn’t set up for the gate.')
  // A colleague on the same device may send what the last person left waiting. Both names are kept.
  if (item.taken_by !== actor.id) {
    const other = await one<{ role: string }>(db, 'select role from public."user" where id = $1', [item.taken_by])
    if (!other || !(other.role === 'admin' || (await dutiesOf(item.taken_by)).gate)) throw new UserError('This was marked by someone who isn’t set up for the gate.')
  }
  if (item.type === 'undo') {
    const m = await one<{ at: Date }>(db, 'select at from attendance.movement where id = $1', [item.id])
    if (m && at.getTime() - m.at.getTime() > 15 * 60_000) throw new UserError('Too late to undo. The class teacher can correct the day.')
    await db.query('insert into attendance.movement_undo (movement_id, at, undone_by) values ($1,$2,$3) on conflict do nothing', [item.id, at, item.taken_by])
    await audit(db, actor, 'gate.undo', '', { changes: { movement: item.id } })
    return
  }
  const stored = await db.query(`insert into attendance.movement (id, student_id, day, direction, at, source, reason, approved_by, taken_by, sent_by, device)
    select $1::uuid,id,$3::date,$4,$5::timestamptz,$6,$7,$8,$9,$10,$11 from public.students where id = $2 on conflict (id) do nothing`,
    [item.id, item.student_id, day, item.direction, at, item.source, item.reason, item.approved_by, item.taken_by, actor.id, device])
  // Nothing stored: either this mark arrived before, which is fine, or the learner isn't there.
  if (!stored.rowCount && !(await one(db, 'select 1 from public.students where id = $1', [item.student_id]))) throw new UserError('That learner is no longer in the records.')
}
