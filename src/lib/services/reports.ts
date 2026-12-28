import writeExcelFile from 'write-excel-file/node'
import { can, className } from '../access'
import { audit } from '../audit'
import type { Actor } from '../auth'
import { rows, type Db } from '../db'
import type { Rules } from '../settings'
import { clockOf } from '../time'
import { daysOf, flagsFor, STATUS, type Scope } from './days'

export type LearnerLine = {
  student_id: number; name: string; admission_no: string | null; sex: string; class_id: number; level: string; stream: string; counted: number; present: number; late: number; absent: number; excused: number
  unknown: number; early: number; no_sign_out: number; missed: number; run: number; rate: number | null
}
/** One line for each learner. rate = days here over days counted. Days with no record at all are never counted against anyone. */
export const learnerLines = (db: Db, r: Rules, s: Scope) => rows<LearnerLine>(db, `
  with d as materialized (select * from attendance.days($1,$2,$3::jsonb,$4,$5,$6)),
  last_here as (select student_id, max(day) filter (where status in ('present','late')) as day from d group by 1),
  t as (select d.student_id, (array_agg(d.class_id order by d.day desc))[1] class_id,
      count(*) filter (where status = 'present') present, count(*) filter (where status = 'late') late, count(*) filter (where status = 'absent') absent,
      count(*) filter (where status = 'excused') excused, count(*) filter (where status in ('unknown','pending')) unknown,
      count(*) filter (where left_early) early, count(*) filter (where sign_out = 'missing') no_sign_out,
      count(*) filter (where status = 'absent' and (l.day is null or d.day > l.day)) run
    from d join last_here l using (student_id) group by d.student_id),
  m as (select student_id, count(*) missed from attendance.flags($1,$2,$3::jsonb,$4,$5,$6) where kind = 'missed_lesson' and coalesce(outcome, '') not in ('mistake','explained') group by 1),
  n as (select t.*, present + late + absent + case when $3::jsonb->>'excused' = 'absent' then excused else 0 end counted from t)
  select n.*, s.name, s.admission_no, s.sex, c.level, c.stream, coalesce(m.missed, 0) missed, case when counted > 0 then round(100.0 * (present + late) / counted, 1) end rate
  from n join public.students s on s.id = n.student_id join public.classes c on c.id = n.class_id left join m on m.student_id = n.student_id
  order by c.level, c.stream, lower(s.name), s.id`, [s.from, s.to, JSON.stringify(r), s.classId ?? null, s.studentId ?? null, s.now ?? new Date()])

export type Total = { label: string; learners: number; counted: number; here: number; late: number; absent: number; excused: number; rate: number | null }
const share = (here: number, counted: number) => (counted ? Math.round((1000 * here) / counted) / 10 : null)
/** Counts only, so the Principal's page can go to the Board without naming a child. */
export function totals(lines: LearnerLine[], by: (l: LearnerLine) => string): Total[] {
  const out = new Map<string, Total>()
  for (const l of lines) {
    const t = out.get(by(l)) ?? { label: by(l), learners: 0, counted: 0, here: 0, late: 0, absent: 0, excused: 0, rate: null }
    t.learners++; t.counted += l.counted; t.here += l.present + l.late; t.late += l.late; t.absent += l.absent; t.excused += l.excused; t.rate = share(t.here, t.counted)
    out.set(t.label, t)
  }
  return [...out.values()]
}
export const atRisk = (lines: LearnerLine[], r: Rules) => lines.filter((l) => l.run >= r.warn_days || (l.counted >= 5 && l.rate !== null && l.rate < r.warn_rate))
  .sort((a, b) => b.run - a.run || (a.rate ?? 100) - (b.rate ?? 100))

export type LessonLine = { class_id: number; level: string; stream: string; subject_id: number; subject: string; teacher: string; expected: number; taken: number; not_taught: number; missing: number; marked: number; attended: number; rate: number | null }
/** Registers and attendance for each class and subject. For a head of department, only their subjects. */
export const lessonLines = (db: Db, r: Rules, s: Scope & { subjects?: number[]; userId?: string }) => rows<LessonLine>(db, `
  with x as (select * from attendance.expected_lessons($1,$2,$3::jsonb,$4) where state <> 'coming' and ($5::int is null or class_id = $5) and ($6::int[] is null or subject_id = any($6)) and ($7::text is null or coalesce(cover_id, user_id) = $7)),
  m as (select x.lesson_id, count(*) marked, count(*) filter (where k.status <> 'absent') attended from x join attendance.lesson l on l.id = x.lesson_id join attendance.register_mark k on k.register_id = l.register_id where l.state = 'taken' group by 1)
  select x.class_id, c.level, c.stream, x.subject_id, b.name subject, string_agg(distinct u.name, ', ') teacher, count(*) expected, count(*) filter (where x.state = 'taken') taken,
    count(*) filter (where x.state = 'not_taught') not_taught, count(*) filter (where x.state = 'missing') missing, coalesce(sum(m.marked), 0) marked, coalesce(sum(m.attended), 0) attended,
    round(100.0 * sum(m.attended) / nullif(sum(m.marked), 0), 1) rate
  from x join public.classes c on c.id = x.class_id join public.subjects b on b.id = x.subject_id left join public."user" u on u.id = coalesce(x.cover_id, x.user_id) left join m on m.lesson_id = x.lesson_id
  group by x.class_id, c.level, c.stream, x.subject_id, b.name, b.sort_order order by b.sort_order, b.name, c.level, c.stream`,
  [s.from, s.to, JSON.stringify(r), s.now ?? new Date(), s.classId ?? null, s.subjects ?? null, s.userId ?? null])

/** Learners who keep missing one subject, for its head of department. */
export const missingSubject = (db: Db, r: Rules, s: Scope & { subjects: number[] }) => rows<{ student_id: number; name: string; level: string; stream: string; subject: string; marked: number; absent: number }>(db, `
  select m.student_id, s.name, c.level, c.stream, b.name subject, count(*) marked, count(*) filter (where m.status = 'absent') absent
  from attendance.lesson l join attendance.register_mark m on m.register_id = l.register_id join public.students s on s.id = m.student_id join public.classes c on c.id = l.class_id join public.subjects b on b.id = l.subject_id
  where l.day between $1 and $2 and l.subject_id = any($3::int[]) and l.state = 'taken' group by m.student_id, s.name, c.level, c.stream, b.name
  having count(*) filter (where m.status = 'absent') >= greatest(3, 0.2 * count(*)) order by absent desc, lower(s.name) limit 100`, [s.from, s.to, s.subjects])

// Excel

type Cell = string | number | null
type Sheet = { sheet: string; head: string[]; data: Cell[][] }
async function workbook(sheets: Sheet[]) {
  const cell = (v: Cell, bold = false) => (v === null || v === '' ? null : typeof v === 'number' ? { type: Number, value: v } : { type: String, value: v, ...(bold ? { fontWeight: 'bold' as const } : {}) })
  return writeExcelFile(sheets.map((s) => ({
    sheet: s.sheet, stickyRowsCount: 1, data: [s.head.map((h) => cell(h, true)), ...s.data.map((row) => row.map((v) => cell(v)))],
    columns: s.head.map((h, i) => ({ width: Math.min(40, Math.max(h.length, ...s.data.slice(0, 200).map((row) => String(row[i] ?? '').length)) + 2) })),
  }))).toBuffer()
}

/** The attendance workbook. A class teacher's holds one class, and the lessons sheet only what that person may see. */
export async function attendanceWorkbook(db: Db, actor: Actor, r: Rules, s: Scope) {
  const wide = can(actor, 'seeAll')
  const [lines, days, lessons, flags] = await Promise.all([learnerLines(db, r, s), daysOf(db, r, s), lessonLines(db, r, s), flagsFor(db, r, s, wide ? undefined : actor)])
  const cls = new Map(lines.map((l) => [l.class_id, className(l)])), dates = [...new Set(days.map((d) => d.day))].sort()
  const letter = { present: 'P', late: 'L', absent: 'A', excused: 'E', pending: '', unknown: '' }, byLearner = new Map<number, Map<string, string>>()
  for (const d of days) (byLearner.get(d.student_id) ?? byLearner.set(d.student_id, new Map()).get(d.student_id)!).set(d.day, letter[d.status])
  const sheets: Sheet[] = [
    { sheet: 'Learners', head: ['Class', 'Learner', 'Admission no.', 'Sex', 'Days counted', 'Present', 'Late', 'Absent', 'Excused', 'No record', 'Attendance %', 'Left early', 'Not signed out', 'Lessons missed while at school', 'Absent days in a row now'],
      data: lines.map((l) => [className(l), l.name, l.admission_no, l.sex, l.counted, l.present, l.late, l.absent, l.excused, l.unknown, l.rate, l.early, l.no_sign_out, l.missed, l.run]) },
    // P present, L late, A absent, E excused, empty = no record
    { sheet: 'Register', head: ['Class', 'Learner', ...dates], data: lines.map((l) => [className(l), l.name, ...dates.map((d) => byLearner.get(l.student_id)?.get(d) ?? null)]) },
    { sheet: 'Every day', head: ['Date', 'Class', 'Learner', 'Admission no.', 'Day', 'Arrived', 'Left', 'Left early', 'Reason for leaving', 'Signed out', 'Roll call', 'Corrected'],
      data: days.filter((d) => d.status !== 'unknown' && d.status !== 'pending').map((d) => [d.day, cls.get(d.class_id) ?? '', d.name, d.admission_no, STATUS[d.status], clockOf(d.arrived_at), clockOf(d.left_at), d.left_early ? 'Yes' : null,
        d.left_early ? d.left_reason ?? 'No reason given' : null, d.sign_out === 'missing' ? 'No' : d.sign_out === 'not_known' ? 'Time not known' : d.sign_out === 'yes' ? 'Yes' : null, d.by_roll_call ? 'Yes' : null, d.corrected ? 'Yes' : null]) },
    { sheet: 'Lessons', head: ['Class', 'Subject', 'Teacher', 'Lessons expected', 'Registers taken', 'Not taught', 'No register', 'Attendance %'],
      data: lessons.map((l) => [className(l), l.subject, l.teacher, l.expected, l.taken, l.not_taught, l.missing, l.rate]) },
    { sheet: 'Gate and lessons differ', head: ['Date', 'Class', 'Learner', 'What differs', 'Period', 'Subject', 'Teacher', 'Answer', 'Note', 'Answered by'],
      data: flags.map((f) => [f.day, className(f), f.name, f.kind === 'missed_lesson' ? 'At school, not in the lesson' : 'In the lesson, no arrival recorded', f.period, f.subject, f.teacher, f.outcome, f.note, f.answered_by]) },
  ]
  await audit(db, actor, 'export', `${s.from} to ${s.to}, ${lines.length} learners`, { changes: { class_id: s.classId ?? null } })
  return workbook(sheets)
}
export async function lessonWorkbook(db: Db, actor: Actor, r: Rules, s: Scope & { subjects: number[] }) {
  const [lines, missing] = await Promise.all([lessonLines(db, r, s), missingSubject(db, r, s)])
  await audit(db, actor, 'export', `Lessons, ${s.from} to ${s.to}`, { changes: { subjects: s.subjects } })
  return workbook([
    { sheet: 'Registers', head: ['Subject', 'Class', 'Teacher', 'Lessons expected', 'Registers taken', 'Not taught', 'No register', 'Attendance %'], data: lines.map((l) => [l.subject, className(l), l.teacher, l.expected, l.taken, l.not_taught, l.missing, l.rate]) },
    { sheet: 'Often missing', head: ['Learner', 'Class', 'Subject', 'Lessons marked', 'Missed'], data: missing.map((m) => [m.name, className(m), m.subject, m.marked, m.absent]) },
  ])
}
