import { cache } from 'react'
import { pool, rows, type Db } from './db'

/** The school's rules. Every one can be changed under School decisions, and none is fixed in the code. */
export const RULES = {
  week: [1, 2, 3, 4, 5], late_after: '08:00', leave_from: '16:30', absent_after: '10:00', close_at: '18:30',
  boarders: 'roll_call' as 'roll_call' | 'gate', early_leave_approver: true, lesson_grace: 10,
  correction_days: 7, warn_days: 3, warn_rate: 85, excused: 'left_out' as 'left_out' | 'absent', card_shows: 'name' as 'name' | 'code',
}
export type Rules = typeof RULES & { tz: string }
type Kind = { type: 'time' } | { type: 'number'; min: number; max: number } | { type: 'yesno' } | { type: 'week' } | { type: 'choice'; options: [string, string][] }

/** What the school has to decide, in the order it matters, with what the system does until then. */
export const DECISIONS: { key: keyof typeof RULES; ask: string; why: string; kind: Kind }[] = [
  { key: 'late_after', ask: 'After what time is a learner late?', why: 'Anyone who signs in after this counts as late.', kind: { type: 'time' } },
  { key: 'leave_from', ask: 'From what time may day scholars go home?', why: 'Signing out before this counts as leaving early and needs a reason.', kind: { type: 'time' } },
  { key: 'boarders', ask: 'How are boarders counted each day?', why: 'Boarders don’t pass the gate each morning, so someone has to call the roll.', kind: { type: 'choice', options: [['roll_call', 'Morning roll call, by class'], ['gate', 'At the gate, like day scholars']] } },
  { key: 'early_leave_approver', ask: 'Must a named staff member approve leaving early?', why: 'The gate has to type who approved it before the learner can go.', kind: { type: 'yesno' } },
  { key: 'absent_after', ask: 'At what time does “not here yet” become “absent”?', why: 'Before this, nobody is called absent today.', kind: { type: 'time' } },
  { key: 'close_at', ask: 'When does the gate close for the day?', why: 'Day scholars who haven’t signed out by then are listed.', kind: { type: 'time' } },
  { key: 'week', ask: 'Which days are school days?', why: 'Other days are never counted.', kind: { type: 'week' } },
  { key: 'correction_days', ask: 'For how many days can teachers correct their own class?', why: 'After that, only the Director of Studies or the digital manager can.', kind: { type: 'number', min: 0, max: 60 } },
  { key: 'lesson_grace', ask: 'How many minutes into a lesson may a learner arrive at school and still be expected in it?', why: 'Someone who reached the gate later than this isn’t flagged for missing that lesson.', kind: { type: 'number', min: 0, max: 60 } },
  { key: 'warn_days', ask: 'After how many absences in a row should someone follow up?', why: 'Learners who reach this are listed for the class teacher and the Principal.', kind: { type: 'number', min: 1, max: 30 } },
  { key: 'warn_rate', ask: 'Below what attendance, in per cent, is a learner at risk?', why: 'Learners below this are listed in the reports.', kind: { type: 'number', min: 1, max: 100 } },
  { key: 'excused', ask: 'How do excused days count?', why: 'It changes every percentage, so agree it before the first report.', kind: { type: 'choice', options: [['left_out', 'Left out of the percentage'], ['absent', 'Counted as days away']] } },
  { key: 'card_shows', ask: 'What is printed on a card?', why: 'A lost card tells a stranger whatever is on it.', kind: { type: 'choice', options: [['name', 'Name, school and code'], ['code', 'School and code only']] } },
]

export type Settings = { rules: Rules; decided: Record<string, { by: string | null; at: Date }>; school: { name: string }; current: { year: number; term: number } }

export async function readSettings(db: Db): Promise<Settings> {
  const [mine, theirs] = await Promise.all([
    rows<{ key: string; value: unknown; decided_by: string | null; updated_at: Date }>(db, 'select key, value, decided_by, updated_at from attendance.setting'),
    rows<{ key: string; value: object }>(db, `select key, value from public.settings where key in ('school', 'current')`),
  ])
  const shared = Object.fromEntries(theirs.map((r) => [r.key, r.value]))
  const known = mine.filter((m) => m.key in RULES)
  return {
    rules: { ...RULES, ...Object.fromEntries(known.map((m) => [m.key, m.value])), tz: 'Africa/Kampala' } as Rules,
    decided: Object.fromEntries(known.map((m) => [m.key, { by: m.decided_by, at: m.updated_at }])),
    school: { name: 'School', ...(shared.school as object) }, current: { year: new Date().getFullYear(), term: 1, ...(shared.current as object) },
  }
}
export const getSettings = cache(() => readSettings(pool()))
