// Invented people for practice and tests. Every learner is surnamed "Sample", so none can pass for a real one.
import { randomBytes, randomUUID } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { hashPassword } from 'better-auth/crypto'
import pg from 'pg'
import { newCode } from '../src/lib/services/setup'
import { addDays, at, dayOf, weekdayOf } from '../src/lib/time'

const biodata = new URL('../tests/biodata/', import.meta.url)
/** The biodata system's own tables, for a database that doesn't have them yet. Never needed beside the real system. */
export async function installBiodata(url: string) {
  const c = new pg.Client({ connectionString: url })
  await c.connect()
  try {
    if ((await c.query(`select to_regclass('public.students') t`)).rows[0].t) return false
    for (const f of readdirSync(biodata).sort()) await c.query(readFileSync(new URL(f, biodata), 'utf8'))
    return true
  } finally { await c.end() }
}

const FIRST = ['Akello', 'Babirye', 'Chandiru', 'Drani', 'Ekyomu', 'Fiona', 'Gonza', 'Hadijah', 'Isabirye', 'Joan', 'Kato', 'Lunkuse', 'Mirembe', 'Nakato', 'Okello', 'Patience', 'Quraish', 'Rukundo', 'Sanyu', 'Tendo', 'Uthman', 'Viola', 'Wasswa', 'Zaituni']
const MIDDLE = ['Amani', 'Baraka', 'Dembe', 'Faraja', 'Imara', 'Jabali', 'Neema', 'Pendo', 'Rehema', 'Subira', 'Tumaini', 'Zawadi']
export const PEOPLE = [
  ['manager', 'Test Manager', 'admin'], ['director', 'Test Director', 'dos'], ['secretary', 'Test Secretary', 'secretary'], ['principal', 'Test Principal', 'teacher'],
  ['gate', 'Test Gate', 'teacher'], ['gate2', 'Test Gatetwo', 'teacher'], ['classteacher', 'Test Classteacher', 'teacher'], ['maths', 'Test Maths', 'teacher'], ['physics', 'Test Physics', 'teacher'], ['english', 'Test English', 'teacher'],
] as const

export async function addSample(db: pg.Client | pg.Pool, o: { perClass: number; levels: string[]; streams: string[]; today?: string; password?: string; history?: number }) {
  const today = o.today ?? dayOf(), year = Number(today.slice(0, 4)), password = o.password ?? randomBytes(9).toString('base64url')
  const hash = await hashPassword(password)
  for (const [id, name, role] of PEOPLE) {
    await db.query(`insert into public."user" (id, name, email, "emailVerified", role) values ($1,$2,$3,false,$4)`, [id, name, `${id}@example.test`, role])
    await db.query(`insert into public.account (id, "accountId", "providerId", "userId", password, "updatedAt") values ($1,$2,'credential',$2,$3,now())`, [randomUUID(), id, hash])
    await db.query('insert into public.staff (user_id, initials) values ($1,$2)', [id, name.slice(5, 7).toUpperCase()])
  }
  await db.query(`insert into public.settings (key, value) values ('school', '{"name":"Practice Secondary School"}'), ('current', $1) on conflict (key) do nothing`, [JSON.stringify({ year, term: 3 })])
  const subject = Object.fromEntries((await db.query('select id, name from public.subjects')).rows.map((s) => [s.name, s.id as number]))
  const classes: { id: number; level: string; stream: string; n: number }[] = []
  for (const level of o.levels) for (const stream of o.streams) {
    const id = (await db.query('insert into public.classes (level, stream) values ($1,$2) on conflict (level, stream) do update set level = excluded.level returning id', [level, stream])).rows[0].id as number
    classes.push({ id, level, stream, n: classes.length })
  }
  // Learners start well before the period, so they count from the first day.
  const learners: { id: number; cls: number; boarder: boolean; n: number }[] = []
  for (const c of classes) for (let i = 0; i < o.perClass; i++) {
    const n = learners.length, boarder = i % 4 === 3
    const id = (await db.query(`insert into public.students (admission_no, name, sex, residence, created_at) values ($1,$2,$3,$4,$5) returning id`,
      [`SAMPLE-${String(n + 1).padStart(4, '0')}`, `${FIRST[n % 24]} ${MIDDLE[Math.floor(n / 24) % 12]} Sample`, n % 2 ? 'F' : 'M', boarder ? 'Boarding' : 'Day', at(`${year}-01-02`, '08:00')])).rows[0].id as number
    await db.query('insert into public.enrolments (student_id, class_id, academic_year) values ($1,$2,$3)', [id, c.id, year])
    await db.query(`insert into attendance.card (code, student_id, issued_by) values ($1,$2,'manager')`, [newCode(), id])
    learners.push({ id, cls: c.id, boarder, n })
  }
  // Real 2027 dates aren't known, so practice uses one long made-up term around today.
  await db.query('insert into attendance.term_dates values ($1, 3, $2, $3)', [year, addDays(today, -60) < `${year}-01-01` ? `${year}-01-01` : addDays(today, -60), `${year}-12-31`])
  await db.query(`insert into attendance.duty (user_id, kind, subject_id) values ('gate','gate',null), ('gate2','gate',null), ('principal','principal',null), ('maths','hod',$1)`, [subject.Mathematics])
  const bells = [['Period 1', '08:00', '08:40'], ['Period 2', '08:40', '09:20'], ['Period 3', '09:20', '10:00'], ['Period 4', '10:30', '11:10'], ['Period 5', '11:10', '11:50'], ['Period 6', '11:50', '12:30'], ['Period 7', '14:00', '14:40'], ['Period 8', '14:40', '15:20']] as const
  const periods: number[] = []
  for (const b of bells) periods.push((await db.query('insert into attendance.period (name, starts_at, ends_at) values ($1,$2,$3) returning id', [...b])).rows[0].id)
  // Three teachers can't be in more than three classes at once, so only the first three classes get a timetable.
  const team = [['maths', subject.Mathematics], ['physics', subject.Physics], ['english', subject['English Language']]] as [string, number][]
  for (const c of classes.slice(0, 3)) {
    for (const [user, sub] of team) await db.query('insert into public.teaching (user_id, class_id, subject_id, academic_year) values ($1,$2,$3,$4)', [user, c.id, sub, year])
    for (let d = 1; d <= 5; d++) for (const [i, p] of periods.entries()) {
      const [user, sub] = team[(i + c.n + d) % 3]!
      await db.query('insert into attendance.timetable (class_id, subject_id, user_id, weekday, period_id, from_day, to_day) values ($1,$2,$3,$4,$5,$6,$7)', [c.id, sub, user, d, p, `${year}-01-01`, `${year}-12-31`])
    }
  }
  await db.query(`insert into public.teaching (user_id, class_id, subject_id, academic_year) values ('classteacher', $1, null, $2)`, [classes[0]!.id, year])
  if (o.history) await addHistory(db, { today, days: o.history, classes, learners, periods, team })
  return { password, classes, learners, periods, subject }
}

/** Made-up marks for the school days before today, so the reports have something to show. */
async function addHistory(db: pg.Client | pg.Pool, h: { today: string; days: number; classes: { id: number; n: number }[]; learners: { id: number; cls: number; boarder: boolean; n: number }[]; periods: number[]; team: [string, number][] }) {
  let seed = 7
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648)
  const bell = ['08:00', '08:40', '09:20', '10:30', '11:10', '11:50', '14:00', '14:40'], ends = ['08:40', '09:20', '10:00', '11:10', '11:50', '12:30', '14:40', '15:20']
  for (let back = h.days; back > 0; back--) {
    const day = addDays(h.today, -back)
    if (weekdayOf(day) > 5) continue
    const here = new Set<number>(), moves: unknown[][] = [], minute = (base: string, plus: number) => new Date(at(day, base).getTime() + plus * 60_000)
    const rolls = new Map(h.classes.map((c) => [c.id, randomUUID()]))
    for (const [cls, id] of rolls) await db.query(`insert into attendance.roll_call (id, class_id, day, scope, at, received_at, taken_by) values ($1,$2,$3,'boarders',$4,$4,'classteacher')`, [id, cls, day, minute('07:00', 0)])
    for (const l of h.learners) {
      if (rnd() < (l.n % 29 === 5 ? 0.4 : 0.05)) continue
      here.add(l.id)
      if (l.boarder) { moves.push([randomUUID(), l.id, 'in', minute('07:00', 0), 'roll_call', false, null, null, rolls.get(l.cls)]); continue }
      moves.push([randomUUID(), l.id, 'in', minute('06:50', Math.floor(rnd() ** 0.8 * 78)), 'card', null, null, null, null])
      const r = rnd()
      if (r < 0.02) moves.push([randomUUID(), l.id, 'out', minute('12:40', Math.floor(rnd() * 60)), 'card', null, 'Family', 'Test Director', null])
      else if (r > 0.05) moves.push([randomUUID(), l.id, 'out', minute('16:35', Math.floor(rnd() * 40)), 'card', null, null, null, null])
    }
    await db.query(`insert into attendance.movement (id, student_id, day, direction, at, received_at, source, late, reason, approved_by, roll_call_id, taken_by, sent_by, device)
      select id, s, $1, d, t, t, src, l, r, a, rc, 'gate', 'gate', 'practice' from unnest($2::uuid[],$3::int[],$4::text[],$5::timestamptz[],$6::text[],$7::boolean[],$8::text[],$9::text[],$10::uuid[]) x(id,s,d,t,src,l,r,a,rc)`, [day, ...[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => moves.map((m) => m[i]))])
    for (const c of h.classes.slice(0, 3)) for (const [i, p] of h.periods.entries()) {
      const [user, sub] = h.team[(i + c.n + weekdayOf(day)) % 3]!, id = randomUUID()
      if (rnd() < 0.06) continue
      const people = h.learners.filter((l) => l.cls === c.id)
      await db.query('begin')
      const lesson = (await db.query(`insert into attendance.lesson (day, period_id, class_id, subject_id, starts_at, ends_at, state, register_id) values ($1,$2,$3,$4,$5,$6,'taken',$7) returning id`, [day, p, c.id, sub, at(day, bell[i]!), at(day, ends[i]!), id])).rows[0].id
      await db.query(`insert into attendance.register (id, lesson_id, state, at, received_at, taken_by, device) values ($1,$2,'taken',$3,$3,$4,'practice')`, [id, lesson, at(day, bell[i]!), user])
      await db.query('insert into attendance.register_mark select $1, * from unnest($2::int[], $3::text[])', [id, people.map((l) => l.id), people.map((l) => (here.has(l.id) ? (rnd() < 0.015 ? 'absent' : rnd() < 0.02 ? 'late' : 'present') : 'absent'))])
      await db.query('commit')
    }
  }
}
