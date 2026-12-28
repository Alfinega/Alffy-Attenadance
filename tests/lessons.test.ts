import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mock, test } from 'node:test'
import { readSheet } from 'read-excel-file/node'
import { pool, tx, UserError } from '../src/lib/db'
import { receive } from '../src/lib/services/gate'
import { answerFlag, correctDay, countAsPresent, daysOf, addExcuse, flagsFor } from '../src/lib/services/days'
import { lessonsSnapshot, saveRegister } from '../src/lib/services/lessons'
import { atRisk, attendanceWorkbook, learnerLines, lessonLines, lessonWorkbook, missingSubject, totals } from '../src/lib/services/reports'
import { classTimetable, saveChoice, saveTimetable, setCover, decide, parseDecision, savePeriod, saveTerm } from '../src/lib/services/setup'
import { registerSchema, type Mark } from '../src/lib/schemas'
import { readSettings } from '../src/lib/settings'
import { at } from '../src/lib/time'
import { cleanUp, freshDatabase, staff } from './helpers'
import type { Actor } from '../src/lib/auth'

const DAY = '2026-12-09', set = (time: string, day = DAY) => mock.timers.setTime(at(day, time).getTime())
mock.timers.enable({ apis: ['Date'], now: at(DAY, '07:30') })
const d = await freshDatabase('att_t_lessons', { today: DAY }); cleanUp(d)
const db = pool(); let { rules } = await readSettings(db)
const [east, west] = d.school.classes.map((c) => c.id) as [number, number], P = d.school.periods, maths = d.school.subject.Mathematics!, physics = d.school.subject.Physics!
const S = d.school.learners.filter((l) => l.cls === east), dayS = S.filter((l) => !l.boarder).map((l) => l.id), all = S.map((l) => l.id)
// Wednesday: who teaches S1 East in each period, from the sample timetable.
const slot = async (subject: number, n = 0) => (await classTimetable(db, east, DAY)).filter((t) => t.weekday === 3 && t.subject_id === subject).sort((a, b) => a.period_id - b.period_id)[n]!.period_id
const m1 = await slot(maths), m2 = await slot(maths, 1), p1 = await slot(physics)
const marks = (away: number[] = [], late: number[] = []) => all.map((student_id) => ({ student_id, status: (away.includes(student_id) ? 'absent' : late.includes(student_id) ? 'late' : 'present') as Mark }))
const reg = (more: object = {}) => registerSchema.parse({ id: randomUUID(), day: DAY, period_id: m1, class_id: east, subject_id: maths, state: 'taken', reason: null, seen: null, at: new Date().toISOString(), device: 'test', taken_by: 'maths', marks: marks(), ...more })
const save = (r: ReturnType<typeof reg>, who: Actor = staff.maths) => tx((t) => saveRegister(t, who, rules, r))
const gate = (items: [number, string, 'in' | 'out'][], day = DAY) => receive(staff.gate, { device: 't', items: items.map(([student_id, time, direction]) => ({ type: 'mark', id: randomUUID(), student_id, direction, at: at(day, time).toISOString(), source: 'card', taken_by: 'gate' })) })
const flags = (who?: Actor) => flagsFor(db, rules, { from: DAY, to: DAY }, who)

test('a teacher sees only their own lessons and classes', async () => {
  const s = await lessonsSnapshot(db, staff.maths, rules, DAY)
  assert.ok(s.lessons.length >= 4); assert.ok(s.lessons.every((l) => l.subject === 'Mathematics')); assert.deepEqual(s.rolls, [])
  assert.deepEqual(Object.keys(s.lists).map(Number).sort((a, b) => a - b), [east, west]); assert.deepEqual(Object.keys(s.lists[east]![0]!).sort(), ['boarder', 'class_id', 'enrolment_id', 'id', 'name'].filter((k) => ['boarder', 'id', 'name'].includes(k)))
  const none = await lessonsSnapshot(db, staff.gate, rules, DAY); assert.deepEqual([none.lessons, none.extra, none.lists], [[], [], {}])
  assert.equal((await lessonsSnapshot(db, staff.classteacher, rules, DAY)).rolls.length, 1)
})
test('a register can’t be taken before the lesson, for someone else’s lesson, or in someone else’s name', async () => {
  set('06:00'); await assert.rejects(save(reg()), /hasn’t started/)
  set('16:00')
  await assert.rejects(save(reg({ taken_by: 'physics' }), staff.physics), /isn’t one of your lessons/); await assert.rejects(save(reg({ taken_by: 'physics' })), /must sign in/)
  await assert.rejects(save(reg({ day: '2026-12-10' })), /hasn’t happened/); await assert.rejects(save(reg({ marks: [{ student_id: d.school.learners.find((l) => l.cls === west)!.id, status: 'present' }] })), /moved class/)
  for (const who of [staff.gate, staff.principal, staff.secretary, staff.classteacher]) await assert.rejects(save(reg({ taken_by: who.id }), who), /isn’t one of your lessons/)
})
let first: ReturnType<typeof reg>
test('the same register sent many times at once is stored once', async () => {
  first = reg({ marks: marks([dayS[0]!, dayS[1]!, dayS[2]!]) })
  const r = await Promise.allSettled([1, 2, 3, 4, 5].map(() => save(first)))
  // A racing repeat may be turned away by the key, which the phone answers by asking again.
  assert.ok(r.some((x) => x.status === 'fulfilled')); assert.deepEqual(await save(first), { ok: true })
  assert.equal((await d.owner.query('select count(*)::int n from attendance.register')).rows[0].n, 1); assert.equal((await d.owner.query('select count(*)::int n from attendance.register_mark')).rows[0].n, 8)
})
test('a second register never overwrites one its sender hadn’t seen', async () => {
  const other = reg({ taken_by: 'director', marks: marks() }), r = await save(other, staff.director)
  assert.equal(r.ok, false); assert.match((r as { error: string }).error, /maths|Maths/)
  assert.equal((await lessonsSnapshot(db, staff.maths, rules, DAY)).lessons.find((l) => l.period_id === m1)!.saved!.id, first.id)
})
test('changing a register needs a reason and keeps the old one', async () => {
  await assert.rejects(save(reg({ seen: first.id })), /Say why/)
  const changed = reg({ seen: first.id, reason: 'Came in after the call', marks: marks([dayS[0]!, dayS[1]!], [dayS[2]!]) }); assert.deepEqual(await save(changed), { ok: true })
  const kept = (await d.owner.query('select previous_id from attendance.register where id = $1', [changed.id])).rows[0]; assert.equal(kept.previous_id, first.id)
  const log = (await d.owner.query(`select changes from public.audit_log where action = 'attendance.lesson.change'`)).rows; assert.equal(log.length, 1); assert.deepEqual(log[0].changes.marks, [{ learner: dayS[2], from: 'absent', to: 'late' }])
  assert.equal((await save(first)).ok, true, 'an old copy arriving late changes nothing'); assert.equal((await lessonsSnapshot(db, staff.maths, rules, DAY)).lessons.find((l) => l.period_id === m1)!.saved!.id, changed.id)
})
test('at school but not in the lesson is flagged; not at school isn’t', async () => {
  assert.equal((await flags()).length, 0, 'no gate marks yet, so nothing to compare')
  await gate([[dayS[0]!, '07:10', 'in'], [dayS[2]!, '07:10', 'in'], [dayS[3]!, '07:15', 'in']])
  const f = await flags(); const missed = f.filter((x) => x.kind === 'missed_lesson')
  assert.deepEqual(missed.map((x) => x.student_id), [dayS[0]]); assert.equal(missed[0]!.teacher, 'Test Maths')
})
test('in the lesson with no arrival is flagged once a day, not once a lesson', async () => {
  await save(reg({ period_id: m2, marks: marks([dayS[0]!, dayS[1]!]) }))
  const f = (await flags()).filter((x) => x.kind === 'not_at_gate'); assert.deepEqual(f.map((x) => x.student_id).sort(), [dayS[4]!, dayS[5]!].filter(Boolean).sort())
})
test('late to school, out for part of it, or excused: no flag', async () => {
  const start = (await d.owner.query('select starts_at from attendance.period where id = $1', [p1])).rows[0].starts_at.slice(0, 5) as string
  const lesson = at(DAY, start).getTime(), hm = (ms: number) => new Date(ms + 3 * 36e5).toISOString().slice(11, 16)
  const n = async () => (await flags()).filter((x) => x.kind === 'missed_lesson' && x.period_id === p1).map((x) => x.student_id)
  await save(reg({ period_id: p1, subject_id: physics, taken_by: 'physics', marks: marks([dayS[1]!, dayS[3]!]) }), staff.physics)
  assert.deepEqual(await n(), [dayS[3]])
  await gate([[dayS[1]!, hm(lesson + 11 * 60_000), 'in']]); assert.deepEqual(await n(), [dayS[3]], 'reached school 11 minutes into the lesson')
  await gate([[dayS[3]!, hm(lesson + 60_000), 'out'], [dayS[3]!, hm(lesson + 30 * 60_000), 'in']]); assert.deepEqual(await n(), [], 'signed out for part of it')
  await addExcuse(db, staff.classteacher, { student_id: dayS[0]!, from_day: DAY, to_day: DAY, kind: 'school_activity', note: 'Football' })
  // The learner who came 11 minutes into this lesson was at school for the later one, so that absence is rightly flagged.
  assert.deepEqual((await flags()).filter((x) => x.kind === 'missed_lesson').map((x) => [x.student_id, x.period_id]), [[dayS[1], m2]])
  await d.owner.query('update attendance.excuse set withdrawn_at = now()')
})
test('who sees and answers which flags', async () => {
  assert.deepEqual((await flags(staff.english)).length, 0); assert.ok((await flags(staff.maths)).length); assert.equal((await flags(staff.classteacher)).length, (await flags()).length)
  const f = (await flags()).find((x) => x.kind === 'missed_lesson')!, answer = { kind: f.kind, student_id: f.student_id, day: f.day, period_id: f.period_id, outcome: 'explained' as const, note: 'Was in the sickbay' }
  await assert.rejects(answerFlag(db, staff.english, rules, answer), /put right/); await assert.rejects(answerFlag(db, staff.secretary, rules, answer), /class teacher/)
  await assert.rejects(answerFlag(db, staff.classteacher, rules, { ...answer, note: null }), /what you found out/)
  await answerFlag(db, staff.classteacher, rules, answer); assert.equal((await flags()).find((x) => x.kind === 'missed_lesson' && x.period_id === f.period_id)!.outcome, 'explained')
})
test('a learner seen in class can be counted as present in one step', async () => {
  const f = (await flags()).find((x) => x.kind === 'not_at_gate')!
  await assert.rejects(countAsPresent(db, staff.maths, rules, f.student_id, DAY), /can’t correct/); await countAsPresent(db, staff.classteacher, rules, f.student_id, DAY)
  const s = (await daysOf(db, rules, { from: DAY, to: DAY, studentId: f.student_id }))[0]!; assert.equal(s.status, 'present'); assert.equal(s.arrived_at, null); assert.equal(s.corrected, true)
  assert.ok(!(await flags()).some((x) => x.student_id === f.student_id && x.kind === 'not_at_gate'))
})
test('cover: a colleague may take that one lesson and no other', async () => {
  const e = (await classTimetable(db, east, DAY)).find((t) => t.weekday === 3 && t.subject_id !== maths && t.subject_id !== physics)!
  const r = reg({ period_id: e.period_id, subject_id: e.subject_id, taken_by: 'gate2' }); await assert.rejects(save(r, staff.gate2), /isn’t one/)
  await setCover(db, staff.director, { day: DAY, period_id: e.period_id, class_id: east, subject_id: e.subject_id, user_id: 'gate2' })
  const s = await lessonsSnapshot(db, staff.gate2, rules, DAY); assert.equal(s.lessons.length, 1); assert.equal(s.lessons[0]!.cover, true)
  assert.deepEqual(await save(r, staff.gate2), { ok: true }); await assert.rejects(save(reg({ period_id: e.period_id, subject_id: e.subject_id, taken_by: 'gate2', day: '2026-12-02' }), staff.gate2), /isn’t one/)
})
test('a lesson that wasn’t taught needs a reason and flags nobody', async () => {
  assert.equal(registerSchema.safeParse({ ...reg(), state: 'not_taught', marks: [] }).success, false)
  const p = await slot(physics, 1), before = (await flags()).length
  assert.deepEqual(await save(reg({ period_id: p, subject_id: physics, taken_by: 'physics', state: 'not_taught', marks: [], reason: 'Teacher at a meeting' }), staff.physics), { ok: true })
  assert.equal((await flags()).length, before); const l = (await lessonLines(db, rules, { from: DAY, to: DAY, classId: east })).find((x) => x.subject === 'Physics')!; assert.equal(l.not_taught, 1)
})
test('an optional subject lists only those who take it', async () => {
  const some = (await d.owner.query('select id, student_id from public.enrolments where class_id = $1 order by id limit 3', [east])).rows
  await saveChoice(db, staff.director, east, physics, 2026, some.map((e) => e.id)); const s = await lessonsSnapshot(db, staff.physics, rules, DAY)
  assert.deepEqual(s.takes[`${east}/${physics}`]!.sort(), some.map((e) => e.student_id).sort())
  const everyone = (await d.owner.query('select id from public.enrolments where class_id = $1', [east])).rows.map((e) => e.id); await saveChoice(db, staff.director, east, physics, 2026, everyone)
  assert.equal((await lessonsSnapshot(db, staff.physics, rules, DAY)).takes[`${east}/${physics}`], undefined)
})
test('the timetable: changes start today, the past stays, clashes and strangers are refused', async () => {
  const now = await classTimetable(db, east, DAY), want = now.map(({ weekday, period_id, subject_id, user_id }) => ({ weekday, period_id, subject_id, user_id }))
  assert.equal(await saveTimetable(db, staff.director, east, DAY, want), 0)
  const moved = want.map((w) => (w.weekday === 5 && w.period_id === P[0] ? { ...w, period_id: P[0]! } : w)).filter((w) => !(w.weekday === 5 && w.period_id === P[7]))
  assert.equal(await saveTimetable(db, staff.director, east, DAY, moved), 1)
  assert.equal((await classTimetable(db, east, '2026-12-04')).length, now.length); assert.equal((await classTimetable(db, east, '2026-12-11')).length, now.length - 1)
  await assert.rejects(saveTimetable(db, staff.director, east, DAY, [{ weekday: 1, period_id: P[0]!, subject_id: maths, user_id: 'english' }]), /isn’t set to teach/)
  await assert.rejects(saveTimetable(db, staff.director, east, '2026-12-01', want), /from today/)
  const w = (await classTimetable(db, west, DAY)).find((t) => t.user_id === 'maths')!, c = now.find((t) => t.user_id === 'maths')!
  await assert.rejects(tx((t) => saveTimetable(t, staff.director, east, DAY, [{ weekday: w.weekday, period_id: w.period_id, subject_id: c.subject_id, user_id: 'maths' }])), /already teaches/)
})
test('decisions: checked, in order, with who decided', async () => {
  assert.throws(() => parseDecision('late_after', ['25:00']), /time/); assert.throws(() => parseDecision('nonsense', ['1']), UserError); assert.throws(() => parseDecision('week', []), /at least one/)
  await assert.rejects(decide(db, staff.manager, rules, 'late_after', '17:00', 'Board'), /follow each other/); await assert.rejects(decide(db, staff.manager, rules, 'late_after', '07:00', ' '), /who/)
  await decide(db, staff.manager, rules, 'late_after', '07:12', 'Made-up meeting'); rules = (await readSettings(db)).rules
  assert.equal((await daysOf(db, rules, { from: DAY, to: DAY, studentId: dayS[3]! }))[0]!.status, 'late'); await decide(db, staff.manager, rules, 'late_after', '08:00', 'x'); rules = (await readSettings(db)).rules
  await assert.rejects(savePeriod(db, staff.manager, null, { name: 'Clash', starts_at: '08:10', ends_at: '08:20' }), /overlaps/)
  await assert.rejects(saveTerm(db, staff.manager, { academic_year: 2026, term: 2, starts_on: '2026-09-01', ends_on: '2026-11-30' }), /overlap/)
})
test('percentages count days here over days recorded, and the excused rule changes them', async () => {
  set('18:45'); await addExcuse(db, staff.secretary, { student_id: dayS[1]!, from_day: '2026-12-08', to_day: '2026-12-08', kind: 'family', note: null })
  const line = async (r = rules) => (await learnerLines(db, r, { from: '2026-12-08', to: DAY, studentId: dayS[1]! }))[0]!
  const a = await line(); assert.deepEqual([a.counted, a.present + a.late, a.excused, a.rate], [1, 1, 1, 100]); const b = await line({ ...rules, excused: 'absent' }); assert.deepEqual([b.counted, b.rate], [2, 50])
  const lines = await learnerLines(db, rules, { from: DAY, to: DAY }), t = totals(lines, (l) => l.level); assert.equal(t.length, 1); assert.equal(t[0]!.learners, 16); assert.equal(t[0]!.here + t[0]!.absent, t[0]!.counted)
  const gone = lines.find((l) => l.absent === 1)!; assert.equal(gone.run, 1); assert.ok(!atRisk([gone], rules).length); assert.ok(atRisk([{ ...gone, run: 3 }], rules).length)
})
test('Excel: a class teacher’s file holds one class, formulas stay text, and each download is logged', async () => {
  await d.owner.query(`update public.students set name = '=1+1 Sample' where id = $1`, [dayS[0]])
  const f = await attendanceWorkbook(db, staff.classteacher, rules, { from: '2026-12-08', to: DAY, classId: east })
  const learners = await readSheet(f, 'Learners'), register = await readSheet(f, 'Register'); assert.equal(learners.length, 9); assert.ok(learners.slice(1).every((r) => r[0] === 'S1 East')); assert.ok(learners.some((r) => r[1] === '=1+1 Sample'))
  assert.deepEqual(register[0]!.slice(0, 4), ['Class', 'Learner', '2026-12-08', '2026-12-09']); assert.ok(register.some((r) => r[3] === 'P')); for (const s of ['Every day', 'Lessons', 'Gate and lessons differ']) assert.ok((await readSheet(f, s)).length > 1, s)
  const h = await lessonWorkbook(db, staff.maths, rules, { from: DAY, to: DAY, subjects: [maths] }), regs = await readSheet(h, 'Registers'); assert.ok(regs.length > 1 && regs.slice(1).every((r) => r[0] === 'Mathematics')); assert.ok(Array.isArray(await missingSubject(db, rules, { from: DAY, to: DAY, subjects: [maths] })))
  assert.equal((await d.owner.query(`select count(*)::int n from public.audit_log where action = 'attendance.export'`)).rows[0].n, 2)
})
test('a corrected leaving time counts: gone before the end of the lesson is not a missed lesson', async () => {
  const day = '2026-12-16', who = dayS[5]!
  set('18:00', day)
  const slots = (await classTimetable(db, east, day)).filter((t) => t.weekday === 3 && t.subject_id === maths), p = (await d.owner.query('select id, starts_at, ends_at from attendance.period where id = any($1::int[]) order by starts_at desc limit 1', [slots.map((x) => x.period_id)])).rows[0]
  await save(reg({ day, period_id: p.id, marks: marks([who]) }))
  const missed = async () => (await flagsFor(db, rules, { from: day, to: day })).filter((x) => x.kind === 'missed_lesson' && x.student_id === who).length
  const left = (time: string) => correctDay(db, staff.director, rules, { student_id: who, day, status: 'present', arrived: '07:00', left: time, left_unknown: false, reason: 'The gate was down' })
  await left(p.starts_at.slice(0, 5)); assert.equal(await missed(), 0); await left('17:00'); assert.equal(await missed(), 1)
})
