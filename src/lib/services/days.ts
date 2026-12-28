import { can, classReach } from '../access'
import { audit } from '../audit'
import type { Actor } from '../auth'
import { one, rows, UserError, type Db } from '../db'
import type { correctionSchema, excuseSchema, followUpSchema } from '../schemas'
import type { Rules } from '../settings'
import { addDays, at, clockOf, dayOf } from '../time'
import type { z } from 'zod'

export type Status = 'present' | 'late' | 'absent' | 'excused' | 'pending' | 'unknown'
export type Day = {
  day: string; term: number; student_id: number; class_id: number; boarder: boolean; status: Status; arrived_at: Date | null; left_at: Date | null
  left_early: boolean; left_reason: string | null; sign_out: 'none' | 'yes' | 'here' | 'not_known' | 'missing'; by_roll_call: boolean; corrected: boolean; excuse: string | null
}
export const STATUS: Record<Status, string> = { present: 'Present', late: 'Late', absent: 'Absent', excused: 'Excused', pending: 'Not here yet', unknown: 'No record' }
export type Scope = { from: string; to: string; classId?: number; studentId?: number; now?: Date }
const args = (r: Rules, s: Scope) => [s.from, s.to, JSON.stringify(r), s.classId ?? null, s.studentId ?? null, s.now ?? new Date()]

export const daysOf = (db: Db, r: Rules, s: Scope) => rows<Day & { name: string; admission_no: string | null }>(db,
  `select d.*, s.name, s.admission_no from attendance.days($1,$2,$3::jsonb,$4,$5,$6) d join public.students s on s.id = d.student_id order by d.day desc, lower(s.name), s.id`, args(r, s))

export type Flag = {
  kind: 'missed_lesson' | 'not_at_gate'; student_id: number; name: string; class_id: number; level: string; stream: string; day: string; period_id: number; period: string
  subject: string; teacher: string | null; outcome: string | null; note: string | null; answered_by: string | null
}
/** The flags someone may see: their own class's, their own lessons', or all of them. */
export const flagsFor = (db: Db, r: Rules, s: Scope, actor?: Actor) => rows<Flag>(db,
  `select f.kind, f.student_id, s.name, f.class_id, c.level, c.stream, f.day, f.period_id, f.period, b.name subject, u.name teacher, f.outcome, f.note, a.name answered_by
   from attendance.flags($1,$2,$3::jsonb,$4,$5,$6) f join public.students s on s.id = f.student_id join public.classes c on c.id = f.class_id join public.subjects b on b.id = f.subject_id
   left join public."user" u on u.id = f.taken_by left join public."user" a on a.id = f.answered_by
   where $7::text is null or f.taken_by = $7 or exists (select 1 from public.teaching t where t.user_id = $7 and t.class_id = f.class_id and t.subject_id is null and t.academic_year = extract(year from f.day))
   order by f.outcome is not null, f.day desc, f.kind desc, c.level, c.stream, lower(s.name), f.period_id`, [...args(r, s), actor && !can(actor, 'seeAll') ? actor.id : null])

/** Who may put a learner's day right: the class teacher for a while, the Director of Studies and the digital manager always. */
export async function mayCorrect(db: Db, actor: Actor, r: Rules, studentId: number, day: string, now = Date.now()) {
  if (can(actor, 'correctAll')) return true
  if (day < addDays(dayOf(now), -r.correction_days)) return false
  const e = await one<{ class_id: number; academic_year: number }>(db, 'select class_id, academic_year from public.enrolments where student_id = $1 and academic_year = $2', [studentId, Number(day.slice(0, 4))])
  return !!e && !can(actor, 'seeAll') && (await classReach(db, actor, e.class_id, e.academic_year)).head
}

export async function correctDay(db: Db, actor: Actor, r: Rules, c: z.output<typeof correctionSchema>, now = new Date()) {
  if (c.day > dayOf(now)) throw new UserError('That day hasn’t come yet.')
  if (!(await mayCorrect(db, actor, r, c.student_id, c.day, now.getTime()))) throw new UserError('You can’t correct this day. Ask the Director of Studies.')
  // One person's correction waits for another's, so the history reads in order.
  await db.query('select pg_advisory_xact_lock(7202612, $1)', [c.student_id])
  const before = (await rows<Day>(db, 'select * from attendance.days($1,$2,$3::jsonb,$4,$5,$6)', args(r, { from: c.day, to: c.day, studentId: c.student_id, now })))[0]
  if (!before) throw new UserError('That isn’t a school day for this learner.')
  const arrived = c.arrived ? at(c.day, c.arrived) : null, left = c.left ? at(c.day, c.left) : null
  if ((arrived && arrived > now) || (left && left > now)) throw new UserError('That time hasn’t come yet.')
  await db.query('insert into attendance.day_correction (student_id, day, status, arrived_at, left_at, left_unknown, reason, made_by, made_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
    [c.student_id, c.day, c.status, arrived, left, c.left_unknown, c.reason, actor.id, now])
  await audit(db, actor, 'day.correct', `${c.day}: ${c.reason}`, { studentId: c.student_id, changes: {
    status: [before.status, c.status], arrived: [clockOf(before.arrived_at) || null, c.arrived], left: [clockOf(before.left_at) || null, c.left ?? (c.left_unknown ? 'not known' : null)] } })
}

export async function addExcuse(db: Db, actor: Actor, e: z.output<typeof excuseSchema>) {
  await mayExcuse(db, actor, e.student_id, e.from_day)
  await db.query('insert into attendance.excuse (student_id, from_day, to_day, kind, note, made_by) values ($1,$2,$3,$4,$5,$6)', [e.student_id, e.from_day, e.to_day, e.kind, e.note, actor.id])
  // The reason can be about health, so the log says only that there is one.
  await audit(db, actor, 'excuse.add', `${e.from_day} to ${e.to_day}`, { studentId: e.student_id })
}
export async function withdrawExcuse(db: Db, actor: Actor, id: number) {
  const e = await one<{ student_id: number; from_day: string }>(db, 'select student_id, from_day from attendance.excuse where id = $1', [id])
  if (!e) throw new UserError('That reason no longer exists.')
  await mayExcuse(db, actor, e.student_id, e.from_day)
  await db.query('update attendance.excuse set withdrawn_by = $2, withdrawn_at = now() where id = $1 and withdrawn_at is null', [id, actor.id])
  await audit(db, actor, 'excuse.withdraw', '', { studentId: e.student_id })
}
async function mayExcuse(db: Db, actor: Actor, studentId: number, day: string) {
  if (can(actor, 'excuseAll')) return
  const e = await one<{ class_id: number }>(db, 'select class_id from public.enrolments where student_id = $1 and academic_year = $2', [studentId, Number(day.slice(0, 4))])
  if (!e || can(actor, 'seeAll') || !(await classReach(db, actor, e.class_id, Number(day.slice(0, 4)))).head) throw new UserError('Only the class teacher or the office can do that.')
}

/** Answers a flag. A learner seen in class but not at the gate can be put down as present in the same step. */
export async function answerFlag(db: Db, actor: Actor, r: Rules, f: z.output<typeof followUpSchema>, now = new Date()) {
  const flag = (await flagsFor(db, r, { from: f.day, to: f.day, studentId: f.student_id, now }, actor)).find((x) => x.kind === f.kind && (f.kind === 'not_at_gate' || x.period_id === f.period_id))
  if (!flag) throw new UserError('That has already been put right.')
  if (can(actor, 'seeAll') && !can(actor, 'correctAll') && !actor.principal) throw new UserError('The class teacher answers this.')
  if (f.outcome !== 'mistake' && !f.note) throw new UserError('Write what you found out.')
  await db.query('insert into attendance.follow_up (kind, student_id, day, period_id, outcome, note, made_by) values ($1,$2,$3,$4,$5,$6,$7)',
    [f.kind, f.student_id, f.day, f.kind === 'not_at_gate' ? 0 : f.period_id, f.outcome, f.note, actor.id])
  await audit(db, actor, 'flag.answer', `${f.day}: ${f.outcome}`, { studentId: f.student_id })
}
export async function countAsPresent(db: Db, actor: Actor, r: Rules, studentId: number, day: string, now = new Date()) {
  const flag = (await flagsFor(db, r, { from: day, to: day, studentId, now }, actor)).find((x) => x.kind === 'not_at_gate')
  if (!flag) throw new UserError('That has already been put right.')
  await correctDay(db, actor, r, { student_id: studentId, day, status: 'present', arrived: null, left: null, left_unknown: false, reason: `Seen in ${flag.subject}, ${flag.period}. No arrival recorded.` }, now)
}

export const historyOf = async (db: Db, studentId: number, day: string) => ({
  marks: await rows<{ id: string; direction: 'in' | 'out'; at: Date; received_at: Date; source: string; reason: string | null; approved_by: string | null; by: string; undone: boolean }>(db,
    `select m.id, m.direction, m.at, m.received_at, m.source, m.reason, m.approved_by, coalesce(u.name, 'someone') "by", exists (select 1 from attendance.movement_undo x where x.movement_id = m.id) undone
     from attendance.movement m left join public."user" u on u.id = m.taken_by where m.student_id = $1 and m.day = $2 order by m.at`, [studentId, day]),
  corrections: await rows<{ status: Status; arrived_at: Date | null; left_at: Date | null; left_unknown: boolean; reason: string; by: string; made_at: Date }>(db,
    `select c.*, coalesce(u.name, 'someone') "by" from attendance.day_correction c left join public."user" u on u.id = c.made_by where c.student_id = $1 and c.day = $2 order by c.id`, [studentId, day]),
  lessons: await rows<{ period: string; subject: string; status: string; teacher: string | null }>(db,
    `select p.name period, b.name subject, m.status, u.name teacher from attendance.lesson l join attendance.register_mark m on m.register_id = l.register_id and m.student_id = $1
     join attendance.register g on g.id = l.register_id join attendance.period p on p.id = l.period_id join public.subjects b on b.id = l.subject_id left join public."user" u on u.id = g.taken_by
     where l.day = $2 order by l.starts_at`, [studentId, day]),
})
export const excusesOf = (db: Db, studentId: number) => rows<{ id: number; from_day: string; to_day: string; kind: string; note: string | null; by: string; withdrawn_at: Date | null }>(db,
  `select e.*, coalesce(u.name, 'someone') "by" from attendance.excuse e left join public."user" u on u.id = e.made_by where e.student_id = $1 order by e.from_day desc, e.id desc limit 30`, [studentId])
