import { randomInt } from 'node:crypto'
import { audit } from '../audit'
import type { Actor } from '../auth'
import { isUniqueViolation, one, rows, UserError, type Db } from '../db'
import type { closedSchema, coverSchema, dutySchema, periodSchema, termSchema } from '../schemas'
import { DECISIONS, type RULES, type Rules } from '../settings'
import { addDays, dayOf } from '../time'
import { timeSchema } from '../schemas'
import { z } from 'zod'

// School decisions

export function parseDecision(key: string, raw: FormDataEntryValue[]): { key: keyof typeof RULES; value: unknown } {
  const d = DECISIONS.find((x) => x.key === key)
  if (!d) throw new UserError('That isn’t one of the school’s decisions.')
  const v = String(raw[0] ?? ''), k = d.kind
  if (k.type === 'time') return { key: d.key, value: timeSchema.parse(v) }
  if (k.type === 'yesno') return { key: d.key, value: v === 'yes' }
  if (k.type === 'number') return { key: d.key, value: z.coerce.number('Enter a number').int().min(k.min, `Enter ${k.min} or more`).max(k.max, `Enter ${k.max} or less`).parse(v) }
  if (k.type === 'week') {
    const week = [...new Set(raw.map(Number))].filter((n) => n >= 1 && n <= 7).sort()
    if (!week.length) throw new UserError('Tick at least one day.')
    return { key: d.key, value: week }
  }
  if (!k.options.some(([o]) => o === v)) throw new UserError('Choose one of the answers.')
  return { key: d.key, value: v }
}
export async function decide(db: Db, actor: Actor, rules: Rules, key: keyof typeof RULES, value: unknown, by: string) {
  if (!by.trim()) throw new UserError('Enter who at the school decided this.')
  const next = { ...rules, [key]: value }
  if (!(next.late_after < next.leave_from && next.leave_from <= next.close_at && next.late_after <= next.absent_after)) throw new UserError('Those times don’t follow each other. Late comes first, then absent, then going home, then closing.')
  await db.query(`insert into attendance.setting (key, value, decided_by, updated_by) values ($1,$2,$3,$4)
    on conflict (key) do update set value = excluded.value, decided_by = excluded.decided_by, updated_by = excluded.updated_by, updated_at = now()`, [key, JSON.stringify(value), by.trim().slice(0, 80), actor.id])
  await audit(db, actor, 'setting', key, { changes: { value: [rules[key], value], decided_by: by.trim() } })
}

export type Term = { academic_year: number; term: number; starts_on: string; ends_on: string }
export const listTerms = (db: Db) => rows<Term>(db, 'select * from attendance.term_dates order by starts_on desc')
export async function saveTerm(db: Db, actor: Actor, t: z.output<typeof termSchema>) {
  if (t.starts_on.slice(0, 4) !== String(t.academic_year) || t.ends_on.slice(0, 4) !== String(t.academic_year)) throw new UserError('Both dates must fall in that year.')
  if (await one(db, 'select 1 from attendance.term_dates where not (academic_year = $1 and term = $2) and starts_on <= $4 and ends_on >= $3', [t.academic_year, t.term, t.starts_on, t.ends_on])) throw new UserError('Those dates overlap another term.')
  await db.query('insert into attendance.term_dates values ($1,$2,$3,$4) on conflict (academic_year, term) do update set starts_on = excluded.starts_on, ends_on = excluded.ends_on', [t.academic_year, t.term, t.starts_on, t.ends_on])
  await audit(db, actor, 'term', `Term ${t.term} ${t.academic_year}`, { changes: t })
}
export const listClosed = (db: Db, year: number) => rows<{ day: string; level: string; reason: string }>(db, 'select * from attendance.closed_day where extract(year from day) = $1 order by day, level', [year])
export async function closeDay(db: Db, actor: Actor, c: z.output<typeof closedSchema>) {
  await db.query('insert into attendance.closed_day values ($1,$2,$3) on conflict (day, level) do update set reason = excluded.reason', [c.day, c.level, c.reason])
  await audit(db, actor, 'closed-day', `${c.day} ${c.level} ${c.reason}`)
}
export async function openDay(db: Db, actor: Actor, day: string, level: string) {
  await db.query('delete from attendance.closed_day where day = $1 and level = $2', [day, level])
  await audit(db, actor, 'closed-day', `${day} ${level} is a school day again`)
}

// Duties

export const listDuties = (db: Db) => rows<{ id: number; user_id: string; name: string; email: string; kind: 'gate' | 'principal' | 'hod'; subject: string | null }>(db,
  `select d.id, d.user_id, u.name, u.email, d.kind, s.name subject from attendance.duty d join public."user" u on u.id = d.user_id left join public.subjects s on s.id = d.subject_id order by d.kind, lower(u.name)`)
export const listStaff = (db: Db) => rows<{ id: string; name: string; email: string; role: string }>(db, `select id, name, email, coalesce(role, 'teacher') as role from public."user" where not coalesce(banned, false) order by lower(name)`)
export async function giveDuty(db: Db, actor: Actor, d: z.output<typeof dutySchema>) {
  await db.query('insert into attendance.duty (user_id, kind, subject_id) values ($1,$2,$3)', [d.user_id, d.kind, d.subject_id]).catch((e) => { if (isUniqueViolation(e)) throw new UserError('They already have that duty.'); throw e })
  await audit(db, actor, 'duty.give', d.kind, { changes: d })
}
export async function endDuty(db: Db, actor: Actor, id: number) {
  const d = await one(db, 'delete from attendance.duty where id = $1 returning user_id, kind, subject_id', [id])
  if (d) await audit(db, actor, 'duty.end', '', { changes: d })
}

// Bell times and the timetable

export type Period = { id: number; name: string; starts_at: string; ends_at: string }
export const listPeriods = (db: Db) => rows<Period>(db, 'select id, name, starts_at, ends_at from attendance.period where active order by starts_at, id')
export async function savePeriod(db: Db, actor: Actor, id: number | null, p: z.output<typeof periodSchema>) {
  if (await one(db, 'select 1 from attendance.period where active and id is distinct from $1 and starts_at < $3 and ends_at > $2', [id, p.starts_at, p.ends_at])) throw new UserError('That overlaps another period.')
  const go = id ? db.query('update attendance.period set name = $2, starts_at = $3, ends_at = $4 where id = $1', [id, p.name, p.starts_at, p.ends_at])
    : db.query('insert into attendance.period (name, starts_at, ends_at) values ($1,$2,$3)', [p.name, p.starts_at, p.ends_at])
  await go.catch((e) => { if (isUniqueViolation(e)) throw new UserError('There’s already a period with that name.'); throw e })
  await audit(db, actor, 'period', `${p.name} ${p.starts_at} to ${p.ends_at}`)
}
export async function endPeriod(db: Db, actor: Actor, id: number) {
  if (await one(db, 'select 1 from attendance.timetable where period_id = $1 and to_day >= $2', [id, dayOf()])) throw new UserError('Lessons are timetabled in that period. Move them first.')
  const p = await one<{ name: string }>(db, 'update attendance.period set active = false where id = $1 returning name', [id])
  if (p) await audit(db, actor, 'period', `${p.name} removed`)
}

export type Slot = { id: number; subject_id: number; user_id: string; weekday: number; period_id: number; subject: string; teacher: string }
export const classTimetable = (db: Db, classId: number, day = dayOf()) => rows<Slot>(db, `select t.id, t.subject_id, t.user_id, t.weekday, t.period_id, s.name subject, u.name teacher
  from attendance.timetable t join public.subjects s on s.id = t.subject_id join public."user" u on u.id = t.user_id where t.class_id = $1 and $2::date between t.from_day and t.to_day order by t.id`, [classId, day])
/** Who teaches what in this class, from the biodata system. Nothing is typed again here. */
export const classTeaching = (db: Db, classId: number, year: number) => rows<{ subject_id: number; user_id: string; subject: string; teacher: string }>(db,
  `select t.subject_id, t.user_id, s.name subject, u.name teacher from public.teaching t join public.subjects s on s.id = t.subject_id join public."user" u on u.id = t.user_id
   where t.class_id = $1 and t.academic_year = $2 order by s.sort_order, s.name, u.name`, [classId, year])

/** Saves one class's week from a day on. Past lessons keep the timetable they had. */
export async function saveTimetable(db: Db, actor: Actor, classId: number, from: string, want: { weekday: number; period_id: number; subject_id: number; user_id: string }[]) {
  if (from < dayOf()) throw new UserError('A timetable can only change from today on.')
  const year = Number(from.slice(0, 4)), key = (s: { weekday: number; period_id: number; subject_id: number; user_id: string }) => `${s.weekday}/${s.period_id}/${s.subject_id}/${s.user_id}`
  await db.query('select pg_advisory_xact_lock(7202613, $1)', [classId])
  const [now, teaching, others] = await Promise.all([classTimetable(db, classId, from), classTeaching(db, classId, year),
    rows<{ weekday: number; period_id: number; user_id: string; teacher: string; cls: string }>(db, `select t.weekday, t.period_id, t.user_id, u.name teacher, trim(c.level || ' ' || c.stream) cls from attendance.timetable t join public."user" u on u.id = t.user_id join public.classes c on c.id = t.class_id
      where t.class_id <> $1 and t.to_day >= $2 and t.from_day <= make_date($3, 12, 31)`, [classId, from, year])])
  const wanted = new Map(want.map((w) => [key(w), w])), cells = new Set<string>()
  for (const w of wanted.values()) {
    if (!teaching.some((t) => t.subject_id === w.subject_id && t.user_id === w.user_id)) throw new UserError('Someone in this timetable isn’t set to teach that subject to this class. Set it in the biodata system first.')
    const cell = `${w.weekday}/${w.period_id}/${w.subject_id}`
    if (cells.has(cell)) throw new UserError('The same subject is in one period twice.')
    cells.add(cell)
    const clash = others.find((o) => o.weekday === w.weekday && o.period_id === w.period_id && o.user_id === w.user_id)
    if (clash) throw new UserError(`${clash.teacher} already teaches ${clash.cls} at that time.`)
  }
  let changed = 0
  for (const s of now) if (!wanted.has(key(s))) {
    changed++
    await db.query('delete from attendance.timetable where id = $1 and from_day >= $2', [s.id, from])
    await db.query('update attendance.timetable set to_day = $2 where id = $1', [s.id, addDays(from, -1)])
  }
  // Anything planned to start later is replaced by this save.
  await db.query('delete from attendance.timetable where class_id = $1 and from_day > $2', [classId, from])
  for (const [k, w] of wanted) if (!now.some((s) => key(s) === k)) {
    changed++
    await db.query('insert into attendance.timetable (class_id, subject_id, user_id, weekday, period_id, from_day, to_day) values ($1,$2,$3,$4,$5,$6,$7)', [classId, w.subject_id, w.user_id, w.weekday, w.period_id, from, `${year}-12-31`])
  }
  if (changed) await audit(db, actor, 'timetable', `From ${from}, ${changed} changes`, { changes: { class_id: classId } })
  return changed
}

export async function setCover(db: Db, actor: Actor, c: z.output<typeof coverSchema>) {
  const key = [c.day, c.period_id, c.class_id, c.subject_id]
  if (!c.user_id) await db.query('delete from attendance.cover where day = $1 and period_id = $2 and class_id = $3 and subject_id = $4', key)
  else await db.query(`insert into attendance.cover (day, period_id, class_id, subject_id, user_id, set_by) values ($1,$2,$3,$4,$5,$6)
    on conflict (day, period_id, class_id, subject_id) do update set user_id = excluded.user_id, set_by = excluded.set_by, set_at = now()`, [...key, c.user_id, actor.id])
  await audit(db, actor, 'cover', c.day, { changes: c })
}

/** Who takes an optional subject. Ticking everyone clears the list, which means the whole class. */
export async function saveChoice(db: Db, actor: Actor, classId: number, subjectId: number, year: number, enrolments: number[]) {
  const all = await rows<{ id: number }>(db, `select e.id from public.enrolments e join public.students s on s.id = e.student_id where e.class_id = $1 and e.academic_year = $2 and s.status = 'active'`, [classId, year])
  const chosen = all.filter((e) => enrolments.includes(e.id))
  if (!chosen.length) throw new UserError('Tick at least one learner.')
  await db.query('delete from attendance.subject_choice c using public.enrolments e where e.id = c.enrolment_id and e.class_id = $1 and e.academic_year = $2 and c.subject_id = $3', [classId, year, subjectId])
  if (chosen.length < all.length) await db.query('insert into attendance.subject_choice select unnest($1::int[]), $2', [chosen.map((c) => c.id), subjectId])
  await audit(db, actor, 'subject-choice', `${chosen.length} of ${all.length}`, { changes: { class_id: classId, subject_id: subjectId } })
}

// Cards

const LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ' // no I, L, O or U, which get misread
/** Random, so a card can't be guessed from a name or a number. 60 bits. */
export const newCode = () => Array.from({ length: 12 }, () => LETTERS[randomInt(32)]).join('')
export const cardsFor = (db: Db, classId: number, year: number) => rows<{ id: number; name: string; code: string | null; issued_at: Date | null }>(db,
  `select s.id, s.name, k.code, k.issued_at from public.students s join public.enrolments e on e.student_id = s.id and e.academic_year = $2 left join attendance.card k on k.student_id = s.id and k.stopped_at is null
   where e.class_id = $1 and s.status = 'active' order by lower(s.name), s.id`, [classId, year])
export async function issueCards(db: Db, actor: Actor, studentIds: number[]) {
  let made = 0
  for (const id of studentIds) made += (await db.query('insert into attendance.card (code, student_id, issued_by) values ($1,$2,$3) on conflict (student_id) where stopped_at is null do nothing', [newCode(), id, actor.id])).rowCount ?? 0
  if (made) await audit(db, actor, 'card.issue', `${made} cards`)
  return made
}
export async function replaceCard(db: Db, actor: Actor, studentId: number, reason: string) {
  const old = await one(db, 'update attendance.card set stopped_at = now(), stopped_reason = $2 where student_id = $1 and stopped_at is null returning code', [studentId, reason.trim().slice(0, 120) || 'Replaced'])
  if (!old) throw new UserError('This learner has no card yet.')
  await db.query('insert into attendance.card (code, student_id, issued_by) values ($1,$2,$3)', [newCode(), studentId, actor.id])
  await audit(db, actor, 'card.replace', reason, { studentId })
}
