import { can, className } from '../access'
import { audit } from '../audit'
import type { Actor } from '../auth'
import { one, rows, UserError, type Db } from '../db'
import type { Mark, registerSchema } from '../schemas'
import type { Rules } from '../settings'
import { addDays, at as instant, clockOf, dayOf } from '../time'
import type { z } from 'zod'

export type LessonKey = { day: string; period_id: number; class_id: number; subject_id: number }
export type Saved = { id: string; state: 'taken' | 'not_taught'; by: string; at: number; reason: string | null; marks: [number, Mark][] }
export type LessonInfo = LessonKey & { period: string; starts: string; ends: string; cls: string; subject: string; cover: boolean; planned: boolean; saved: Saved | null }
export type LessonsSnapshot = {
  now: number; day: string; today: string; me: { id: string; name: string }; lessons: LessonInfo[]
  extra: { class_id: number; subject_id: number; cls: string; subject: string }[]; periods: { id: number; name: string; starts: string; ends: string }[]
  lists: Record<number, { id: number; name: string; boarder: boolean }[]>; takes: Record<string, number[]>
  gate: Record<number, string>; rolls: { class_id: number; cls: string; taken: string | null }[]; boarders: Rules['boarders']
}

/** Everything a teacher's phone needs for one day: their lessons, their class lists and what the gate has seen. */
export async function lessonsSnapshot(db: Db, actor: Actor, rules: Rules, day: string, open?: LessonKey): Promise<LessonsSnapshot> {
  const now = Date.now(), today = dayOf(now), year = Number(day.slice(0, 4)), rule = JSON.stringify(rules)
  if (day > today) throw new UserError('That day hasn’t come yet.')
  const teaching = await rows<{ class_id: number; subject_id: number | null }>(db, 'select class_id, subject_id from public.teaching where user_id = $1 and academic_year = $2', [actor.id, year])
  type Row = { period_id: number; class_id: number; subject_id: number; cover: boolean; planned: boolean }
  const mine: Row[] = await rows<Row>(db, `select period_id, class_id, subject_id, cover_id is not null cover, true planned
    from attendance.expected_lessons($1, $1, $3::jsonb, $4) where coalesce(cover_id, user_id) = $2
    union select l.period_id, l.class_id, l.subject_id, false, false from attendance.lesson l join attendance.register g on g.id = l.register_id where l.day = $1 and g.taken_by = $2
      and not exists (select 1 from attendance.expected_lessons($1, $1, $3::jsonb, $4) x where x.period_id = l.period_id and x.class_id = l.class_id and x.subject_id = l.subject_id)`, [day, actor.id, rule, new Date(now)])
  if (open && !mine.some((m) => m.period_id === open.period_id && m.class_id === open.class_id && m.subject_id === open.subject_id)
    && (await mayTake(db, actor, { ...open, day }))) mine.push({ ...open, cover: false, planned: true })
  const rollClasses = await rows<{ id: number; level: string; stream: string; taken: Date | null }>(db, `select c.id, c.level, c.stream, max(r.at) taken from public.classes c
    left join attendance.roll_call r on r.class_id = c.id and r.day = $2 where c.id = any($1::int[]) group by c.id`, [teaching.filter((t) => t.subject_id === null).map((t) => t.class_id), day])

  const classIds = [...new Set([...mine.map((m) => m.class_id), ...teaching.map((t) => t.class_id)])]
  const [classes, subjects, periods, people, takes, saved, gate] = await Promise.all([
    rows<{ id: number; level: string; stream: string }>(db, 'select id, level, stream from public.classes where id = any($1::int[])', [classIds]),
    rows<{ id: number; name: string }>(db, 'select id, name from public.subjects'),
    rows<{ id: number; name: string; starts_at: string; ends_at: string; active: boolean }>(db, 'select * from attendance.period order by starts_at, id'),
    classLists(db, classIds, year),
    rows<{ class_id: number; subject_id: number; student_id: number }>(db, `select e.class_id, t.subject_id, e.student_id from attendance.subject_choice t join public.enrolments e on e.id = t.enrolment_id
      where e.academic_year = $1 and e.class_id = any($2::int[])`, [year, classIds]),
    rows<{ period_id: number; class_id: number; subject_id: number; id: string; state: 'taken' | 'not_taught'; at: Date; reason: string | null; by: string; marks: [number, Mark][] | null }>(db,
      `select l.period_id, l.class_id, l.subject_id, g.id, g.state, g.at, g.reason, coalesce(u.name, 'someone') "by",
         (select json_agg(json_build_array(m.student_id, m.status)) from attendance.register_mark m where m.register_id = g.id) marks
       from attendance.lesson l join attendance.register g on g.id = l.register_id left join public."user" u on u.id = g.taken_by where l.day = $1 and l.class_id = any($2::int[])`, [day, classIds]),
    rows<{ student_id: number; status: string; arrived_at: Date | null; left_at: Date | null }>(db,
      `select d.student_id, d.status, d.arrived_at, d.left_at from unnest($3::int[]) c cross join lateral attendance.days($1, $1, $2::jsonb, c, null, $4) d`, [day, rule, classIds, new Date(now)]),
  ])
  const cls = new Map(classes.map((c) => [c.id, className(c)])), sub = new Map(subjects.map((s) => [s.id, s.name])), per = new Map(periods.map((p) => [p.id, p]))
  const lists: LessonsSnapshot['lists'] = {}, chosen: LessonsSnapshot['takes'] = {}
  for (const p of people) (lists[p.class_id] ??= []).push({ id: p.id, name: p.name, boarder: p.boarder })
  for (const t of takes) (chosen[`${t.class_id}/${t.subject_id}`] ??= []).push(t.student_id)
  return {
    now, day, today, me: { id: actor.id, name: actor.name }, lists, takes: chosen, boarders: rules.boarders,
    periods: periods.filter((p) => p.active).map((p) => ({ id: p.id, name: p.name, starts: p.starts_at, ends: p.ends_at })),
    lessons: mine.map((m) => {
      const p = per.get(m.period_id)!, s = saved.find((x) => x.period_id === m.period_id && x.class_id === m.class_id && x.subject_id === m.subject_id)
      return { ...m, day, period: p.name, starts: p.starts_at, ends: p.ends_at, cls: cls.get(m.class_id)!, subject: sub.get(m.subject_id)!, saved: s ? { id: s.id, state: s.state, by: s.by, at: s.at.getTime(), reason: s.reason, marks: s.marks ?? [] } : null }
    }).sort((a, b) => a.starts.localeCompare(b.starts) || a.cls.localeCompare(b.cls)),
    extra: teaching.flatMap((t) => (t.subject_id ? [{ class_id: t.class_id, subject_id: t.subject_id, cls: cls.get(t.class_id)!, subject: sub.get(t.subject_id)! }] : [])),
    // Why a learner is away stays with the class teacher. A subject teacher sees only that it's excused.
    gate: Object.fromEntries(gate.flatMap((g) => { const s = hint(g); return s ? [[g.student_id, s]] : [] })),
    rolls: rollClasses.map((r) => ({ class_id: r.id, cls: className(r), taken: r.taken ? clockOf(r.taken) : null })),
  }
}
const hint = (g: { status: string; arrived_at: Date | null; left_at: Date | null }) =>
  g.left_at ? `Left school at ${clockOf(g.left_at)}` : g.status === 'excused' ? 'Excused today' : g.status === 'absent' || g.status === 'pending' ? 'Not signed in at school' : g.status === 'late' && g.arrived_at ? `Reached school at ${clockOf(g.arrived_at)}` : ''

export const classLists = (db: Db, classIds: number[], year: number) => rows<{ id: number; name: string; class_id: number; boarder: boolean; enrolment_id: number }>(db,
  `select s.id, s.name, e.class_id, e.id enrolment_id, coalesce(s.residence, '') ilike 'board%' boarder from public.students s join public.enrolments e on e.student_id = s.id
   where e.academic_year = $1 and e.class_id = any($2::int[]) and s.status = 'active' order by lower(s.name), s.id`, [year, classIds])

/** The subject's teacher in that class, whoever the timetable or a cover names, the Director of Studies and the digital manager. */
export async function mayTake(db: Db, actor: Actor, k: LessonKey) {
  if (can(actor, 'correctAll')) return true
  return !!(await one(db, `select 1 from public.teaching where user_id = $1 and class_id = $2 and subject_id = $3 and academic_year = extract(year from $4::date)
    union all select 1 from attendance.cover where user_id = $1 and class_id = $2 and subject_id = $3 and day = $4 and period_id = $5
    union all select 1 from attendance.timetable where user_id = $1 and class_id = $2 and subject_id = $3 and $4::date between from_day and to_day and weekday = extract(isodow from $4::date) and period_id = $5 limit 1`,
    [actor.id, k.class_id, k.subject_id, k.day, k.period_id]))
}

export type SaveResult = { ok: true } | { ok: false; error: string; clash?: { id: string; by: string; at: number } }

/** Stores a register once, however often it's sent, and never over a colleague's register the sender hasn't seen. */
export async function saveRegister(db: Db, actor: Actor, rules: Rules, r: z.output<typeof registerSchema>, now = Date.now()): Promise<SaveResult> {
  if (r.taken_by !== actor.id) throw new UserError('The teacher who took this register must sign in to send it.')
  if (await one(db, 'select 1 from attendance.register where id = $1', [r.id])) return { ok: true }
  if (!(await mayTake(db, actor, r))) throw new UserError('This isn’t one of your lessons.')
  const today = dayOf(now), taken = new Date(Math.min(Date.parse(r.at), now))
  if (r.day > today) throw new UserError('That lesson hasn’t happened yet.')
  if (!can(actor, 'correctAll') && r.day < addDays(today, -Math.max(1, rules.correction_days))) throw new UserError(`Registers close after ${Math.max(1, rules.correction_days)} days. Ask the Director of Studies.`)
  const period = await one<{ starts_at: string; ends_at: string }>(db, 'select starts_at, ends_at from attendance.period where id = $1', [r.period_id])
  if (!period) throw new UserError('That period no longer exists.')
  const starts = instant(r.day, period.starts_at), ends = instant(r.day, period.ends_at)
  if (taken.getTime() < starts.getTime() - 15 * 60_000) throw new UserError('This lesson hasn’t started yet.')
  const year = Number(r.day.slice(0, 4)), ids = r.marks.map((m) => m.student_id)
  if (new Set(ids).size !== ids.length) throw new UserError('A learner is in this register twice.')
  const known = await rows<{ student_id: number }>(db, 'select student_id from public.enrolments where class_id = $1 and academic_year = $2 and student_id = any($3::int[])', [r.class_id, year, ids])
  if (known.length !== ids.length) throw new UserError('Someone in this register has moved class. Refresh and take it again.')

  // Only one of two people saving at the same moment gets to create the lesson; the other waits here, then sees it.
  const fresh = await one<{ id: number }>(db, `insert into attendance.lesson (day, period_id, class_id, subject_id, starts_at, ends_at, state, register_id) values ($1,$2,$3,$4,$5,$6,$7,$8)
    on conflict (day, period_id, class_id, subject_id) do nothing returning id`, [r.day, r.period_id, r.class_id, r.subject_id, starts, ends, r.state, r.id])
  const existing = fresh ? undefined : await one<{ id: number; register_id: string }>(db, 'select id, register_id from attendance.lesson where day = $1 and period_id = $2 and class_id = $3 and subject_id = $4 for update', [r.day, r.period_id, r.class_id, r.subject_id])
  const lesson = (fresh ?? existing)!, before = existing?.register_id ?? null
  if (before === r.id) return { ok: true }
  if (before && before !== r.seen) {
    const other = (await one<{ id: string; by: string; at: Date }>(db, `select g.id, coalesce(u.name, 'someone') "by", g.at from attendance.register g left join public."user" u on u.id = g.taken_by where g.id = $1`, [before]))!
    return { ok: false, error: `${other.by} saved this register at ${clockOf(other.at)}, after you opened it. Yours is still on this phone.`, clash: { ...other, at: other.at.getTime() } }
  }
  if (before && !r.reason) throw new UserError('Say why you’re changing this register.')
  await db.query('insert into attendance.register (id, lesson_id, previous_id, state, reason, at, taken_by, device) values ($1,$2,$3,$4,$5,$6,$7,$8)', [r.id, lesson.id, before, r.state, r.reason, taken, actor.id, r.device])
  await db.query('insert into attendance.register_mark (register_id, student_id, status) select $1, s, m from unnest($2::int[], $3::text[]) x(s, m)', [r.id, ids, r.marks.map((m) => m.status)])
  if (before) {
    await db.query('update attendance.lesson set register_id = $2, state = $3 where id = $1', [lesson.id, r.id, r.state])
    const changes = await rows(db, `select coalesce(a.student_id, b.student_id) learner, a.status "from", b.status "to" from (select * from attendance.register_mark where register_id = $1) a
      full join (select * from attendance.register_mark where register_id = $2) b on a.student_id = b.student_id where a.status is distinct from b.status`, [before, r.id])
    await audit(db, actor, 'lesson.change', `${r.day}: ${r.reason}`, { changes: { lesson: lesson.id, marks: changes } })
  }
  return { ok: true }
}
