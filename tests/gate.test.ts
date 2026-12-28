import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mock, test } from 'node:test'
import { pool } from '../src/lib/db'
import { receive, gateSnapshot } from '../src/lib/services/gate'
import { addExcuse, answerFlag, correctDay, countAsPresent, daysOf, flagsFor, historyOf, withdrawExcuse } from '../src/lib/services/days'
import { closeDay, replaceCard } from '../src/lib/services/setup'
import { readSettings } from '../src/lib/settings'
import { at } from '../src/lib/time'
import { cleanUp, freshDatabase, staff } from './helpers'

// Wednesday 9 December 2026, with the clock under the test's control.
const DAY = '2026-12-09', set = (time: string, day = DAY) => mock.timers.setTime(at(day, time).getTime())
mock.timers.enable({ apis: ['Date'], now: at(DAY, '06:30') })
const d = await freshDatabase('att_t_gate', { today: DAY }); cleanUp(d)
const db = pool(), { rules } = await readSettings(db)
const east = d.school.classes[0]!.id, west = d.school.classes[1]!.id
const day = d.school.learners.filter((l) => l.cls === east && !l.boarder).map((l) => l.id), boarders = d.school.learners.filter((l) => l.cls === east && l.boarder).map((l) => l.id)
const mark = (student_id: number, time: string, direction: 'in' | 'out' = 'in', more: object = {}) => ({ type: 'mark', id: randomUUID(), student_id, direction, at: at(DAY, time).toISOString(), source: 'card', taken_by: 'gate', ...more })
const send = (items: object[], who = staff.gate) => receive(who, { device: 'test', items })
const status = async (id: number, on = DAY) => (await daysOf(db, rules, { from: on, to: on, studentId: id }))[0]!
const count = async (sql: string) => Number((await d.owner.query(sql)).rows[0].n)

test('before anyone has signed in nobody is called absent', async () => {
  set('07:00')
  assert.equal((await status(day[0]!)).status, 'pending')
  assert.equal((await status(boarders[0]!)).status, 'unknown')
})
test('on time, late, and the same mark sent three times is stored once', async () => {
  set('08:30')
  const a = mark(day[0]!, '07:12'), b = mark(day[1]!, '08:01')
  assert.deepEqual((await send([a, b])).map((r) => r.ok), [true, true])
  assert.deepEqual((await send([a, b])).map((r) => r.ok), [true, true], 'a repeat is answered as stored, so the device can forget it')
  await Promise.all([send([a]), send([a]), send([a, b])])
  assert.equal(await count('select count(*) n from attendance.movement'), 2)
  assert.equal((await status(day[0]!)).status, 'present'); assert.equal((await status(day[1]!)).status, 'late')
})
test('exactly on the late time is not late', async () => { set('08:30'); await send([mark(day[2]!, '08:00')]); assert.equal((await status(day[2]!)).status, 'present') })
test('signed out without signing in still counts as here, with no arrival time made up', async () => {
  set('17:00', '2026-12-08'); await send([{ ...mark(day[5]!, '16:45', 'out'), at: at('2026-12-08', '16:45').toISOString() }])
  const s = await status(day[5]!, '2026-12-08'); assert.equal(s.status, 'present'); assert.equal(s.arrived_at, null); assert.equal(s.sign_out, 'yes'); set('08:30')
})
test('two gates scanning the same learner still make one arrival, at the earlier time', async () => {
  await send([mark(day[0]!, '07:20', 'in', { taken_by: 'gate2' })], staff.gate2)
  const s = await status(day[0]!); assert.equal(s.arrived_at!.getTime(), at(DAY, '07:12').getTime())
})
test('absent only after the cut-off', async () => {
  set('09:59'); assert.equal((await status(day[3]!)).status, 'pending')
  set('10:00'); assert.equal((await status(day[3]!)).status, 'absent')
})
test('leaving early keeps the reason, going out and back counts as here', async () => {
  set('13:30')
  await send([mark(day[0]!, '11:00', 'out', { reason: 'Appointment', approved_by: 'Test Director' })])
  let s = await status(day[0]!); assert.equal(s.left_early, true); assert.equal(s.left_reason, 'Appointment'); assert.equal(s.sign_out, 'yes')
  await send([mark(day[0]!, '12:15')])
  s = await status(day[0]!); assert.equal(s.left_at, null); assert.equal(s.left_early, false); assert.equal(s.sign_out, 'here'); assert.equal(s.arrived_at!.getTime(), at(DAY, '07:12').getTime())
})
test('a forgotten sign-out is listed after closing, and no time is made up', async () => {
  set('17:00'); await send([mark(day[1]!, '16:40', 'out')]); assert.equal((await status(day[1]!)).left_early, false)
  assert.equal((await status(day[0]!)).sign_out, 'here')
  set('18:31'); const s = await status(day[0]!); assert.equal(s.sign_out, 'missing'); assert.equal(s.left_at, null); assert.equal(s.status, 'present')
  await correctDay(db, staff.classteacher, rules, { student_id: day[0]!, day: DAY, status: 'present', arrived: '07:12', left: null, left_unknown: true, reason: 'Went home, forgot to scan' })
  assert.equal((await status(day[0]!)).sign_out, 'not_known')
})
test('undo at the gate: soon only, and the mark stays in the history', async () => {
  set('19:00')
  const wrong = mark(day[4]!, '18:50'); await send([wrong]); assert.equal((await status(day[4]!)).status, 'late')
  assert.equal((await send([{ type: 'undo', id: wrong.id, at: at(DAY, '18:52').toISOString(), taken_by: 'gate' }]))[0]!.ok, true)
  assert.equal((await status(day[4]!)).status, 'absent')
  const h = await historyOf(db, day[4]!, DAY); assert.equal(h.marks.length, 1); assert.equal(h.marks[0]!.undone, true)
  const old = mark(day[4]!, '17:00'); await send([old])
  assert.match((await send([{ type: 'undo', id: old.id, at: at(DAY, '18:00').toISOString(), taken_by: 'gate' }]))[0]!.error!, /Too late/)
  await send([{ type: 'undo', id: old.id, at: at(DAY, '17:01').toISOString(), taken_by: 'gate' }])
})
test('an undo that arrives before its mark still works', async () => {
  const m = mark(day[5]!, '18:55')
  await send([{ type: 'undo', id: m.id, at: at(DAY, '18:56').toISOString(), taken_by: 'gate' }]); await send([m])
  assert.equal((await status(day[5]!)).status, 'absent')
})
test('boarders: no record until the roll is called, then absent if not named', async () => {
  set('07:00', '2026-12-10')
  const roll = (id: string, who: string) => ({ type: 'roll', id, class_id: east, scope: 'boarders', at: at('2026-12-10', '06:55').toISOString(), taken_by: who, marks: [{ id: randomUUID(), student_id: boarders[0]!, late: false }] })
  assert.equal((await status(boarders[0]!, '2026-12-10')).status, 'unknown')
  const r = roll(randomUUID(), 'classteacher')
  assert.equal((await send([r], staff.classteacher))[0]!.ok, true); assert.equal((await send([r], staff.classteacher))[0]!.ok, true)
  const s = await status(boarders[0]!, '2026-12-10'); assert.equal(s.status, 'present'); assert.equal(s.by_roll_call, true); assert.equal(s.sign_out, 'none')
  assert.equal((await status(boarders[1]!, '2026-12-10')).status, 'absent'); assert.equal((await status(day[0]!, '2026-12-10')).status, 'pending')
  assert.match((await send([roll(randomUUID(), 'maths')], staff.maths))[0]!.error!, /not the class teacher/)
  assert.match((await send([{ ...roll(randomUUID(), 'classteacher'), class_id: west }], staff.director))[0]!.error!, /must sign in/)
})
test('a roll naming someone from another class is refused whole', async () => {
  const other = d.school.learners.find((l) => l.cls === west)!.id, before = await count('select count(*) n from attendance.roll_call')
  const r = await send([{ type: 'roll', id: randomUUID(), class_id: east, scope: 'all', at: at('2026-12-10', '06:59').toISOString(), taken_by: 'classteacher', marks: [{ id: randomUUID(), student_id: other, late: false }] }], staff.classteacher)
  assert.match(r[0]!.error!, /moved class/); assert.equal(await count('select count(*) n from attendance.roll_call'), before)
})
test('a day when the gate was never used counts against nobody', async () => {
  set('12:00', '2026-12-11'); assert.equal((await status(day[0]!, '2026-12-10')).status, 'unknown'); assert.equal((await status(day[0]!, '2026-12-11')).status, 'unknown')
})
test('who may use the gate, and marks a colleague left waiting', async () => {
  set('12:00', '2026-12-11')
  assert.match((await send([mark(day[0]!, '07:00')], staff.maths))[0]!.error!, /isn’t set up for the gate/)
  const left = mark(day[3]!, '08:30', 'in', { at: at('2026-12-11', '07:30').toISOString(), taken_by: 'gate' })
  assert.equal((await send([left], staff.gate2))[0]!.ok, true)
  const row = (await d.owner.query('select taken_by, sent_by from attendance.movement where id = $1', [left.id])).rows[0]; assert.deepEqual(row, { taken_by: 'gate', sent_by: 'gate2' })
  assert.match((await send([{ ...left, id: randomUUID(), taken_by: 'maths' }], staff.gate2))[0]!.error!, /isn’t set up for the gate/)
})
test('one bad mark doesn’t hold up the others, a wrong clock can’t make a future mark, and old marks are refused', async () => {
  set('12:00', '2026-12-11')
  const r = await send([mark(999999, '07:00'), { type: 'mark', id: 'nonsense' }, { ...mark(day[6 % day.length]!, '07:00'), at: '2026-12-31T04:00:00Z' }, { ...mark(day[0]!, '07:00'), at: '2026-11-01T04:00:00Z' }])
  assert.deepEqual(r.map((x) => x.ok), [false, false, true, false])
  assert.equal(await count(`select count(*) n from attendance.movement where at > '2026-12-11T09:00:01Z'`), 0)
})
test('corrections: reason and history kept, newest counts, later scans still count', async () => {
  set('08:00', '2026-12-11')
  const s = day[1]!, on = '2026-12-11'
  const fix = (more: object) => correctDay(db, staff.classteacher, rules, { student_id: s, day: on, status: 'absent', arrived: null, left: null, left_unknown: false, reason: 'Card used by a friend', ...more } as Parameters<typeof correctDay>[3])
  await send([{ ...mark(s, '07:00'), at: at(on, '07:00').toISOString() }]); await fix({}); assert.equal((await status(s, on)).status, 'absent'); assert.equal((await status(s, on)).corrected, true)
  set('08:20', on); await send([{ ...mark(s, '08:10'), at: at(on, '08:10').toISOString() }]); assert.equal((await status(s, on)).status, 'late', 'they really came later')
  set('09:00', on); await fix({ status: 'present', arrived: '07:50', reason: 'Queue at the gate' }); assert.equal((await status(s, on)).status, 'present')
  assert.equal((await historyOf(db, s, on)).corrections.length, 2)
  assert.equal(await count(`select count(*) n from public.audit_log where action = 'attendance.day.correct' and student_id = ${s}`), 2)
  await assert.rejects(fix({ status: 'present', arrived: '18:00' }), /hasn’t come yet/)
})
test('who may correct: own class for a week, the Director of Studies always, others never', async () => {
  set('12:00', '2026-12-16'); const c = { student_id: day[0]!, day: DAY, status: 'present' as const, arrived: null, left: null, left_unknown: false, reason: 'Checked' }
  await correctDay(db, staff.classteacher, rules, c)
  set('12:00', '2026-12-17'); await assert.rejects(correctDay(db, staff.classteacher, rules, c), /Director of Studies/); await correctDay(db, staff.director, rules, c)
  for (const who of [staff.maths, staff.principal, staff.secretary, staff.gate]) await assert.rejects(correctDay(db, who, rules, { ...c, day: '2026-12-16' }), /can’t correct/, who.id)
  const other = d.school.learners.find((l) => l.cls === west)!.id; await assert.rejects(correctDay(db, staff.classteacher, rules, { ...c, student_id: other, day: '2026-12-16' }), /can’t correct/)
})
test('excuses: away becomes excused, being here wins, withdrawing puts it back, the log keeps the reason private', async () => {
  set('12:00', '2026-12-16'); await send([{ ...mark(day[0]!, '07:00'), at: at('2026-12-16', '07:00').toISOString() }])
  await addExcuse(db, staff.classteacher, { student_id: day[3]!, from_day: '2026-12-15', to_day: '2026-12-16', kind: 'sick', note: 'Invented illness' })
  assert.equal((await status(day[3]!, '2026-12-16')).status, 'excused')
  await send([{ ...mark(day[3]!, '07:00'), at: at('2026-12-16', '11:00').toISOString() }]); assert.equal((await status(day[3]!, '2026-12-16')).status, 'late')
  assert.equal((await status(day[3]!, '2026-12-15')).status, 'excused')
  const id = (await d.owner.query('select id from attendance.excuse')).rows[0].id; await withdrawExcuse(db, staff.secretary, id); assert.equal((await status(day[3]!, '2026-12-15')).status, 'unknown')
  assert.equal(await count(`select count(*) n from public.audit_log where detail ilike '%illness%' or changes::text ilike '%illness%' or detail ilike '%sick%'`), 0)
  await assert.rejects(addExcuse(db, staff.maths, { student_id: day[3]!, from_day: '2026-12-16', to_day: '2026-12-16', kind: 'sick', note: null }), /class teacher or the office/)
})
test('closed days and weekends are not school days', async () => {
  set('12:00', '2026-12-16'); await closeDay(db, staff.manager, { day: '2026-12-14', level: '', reason: 'Made-up holiday' }); await closeDay(db, staff.manager, { day: '2026-12-15', level: 'S4', reason: 'Exams' })
  const days = await daysOf(db, rules, { from: '2026-12-11', to: '2026-12-16', studentId: day[0]! }); assert.deepEqual(days.map((x) => x.day), ['2026-12-16', '2026-12-15', '2026-12-11'])
})
test('a learner who left the school stops counting after their last day', async () => {
  set('12:00', '2026-12-17'); await d.owner.query(`update public.students set status = 'withdrawn' where id = $1`, [day[1]])
  const days = await daysOf(db, rules, { from: DAY, to: '2026-12-17', studentId: day[1]! }); assert.equal(days[0]!.day, '2026-12-11')
  await d.owner.query(`update public.students set status = 'active' where id = $1`, [day[1]])
})
test('the gate’s list: sent once, then only when it changes; a stopped card is off it', async () => {
  const a = await gateSnapshot(db, staff.gate, rules, null); assert.equal(a.roster!.length, 16); assert.ok(a.roster![0]!.code)
  assert.deepEqual(Object.keys(a.roster![0]!).sort(), ['boarder', 'cls', 'code', 'id', 'name', 'no'], 'nothing else about a child reaches the gate')
  assert.equal((await gateSnapshot(db, staff.gate, rules, a.rosterId)).roster, null)
  const old = a.roster!.find((s) => s.id === day[0])!.code; await replaceCard(db, staff.secretary, day[0]!, 'Lost')
  const b = await gateSnapshot(db, staff.gate, rules, a.rosterId); assert.ok(b.roster); assert.ok(!b.roster!.some((s) => s.code === old))
})
test('nothing can be edited or removed, even by the database’s owner', async () => {
  for (const t of ['movement', 'day_correction', 'roll_call', 'movement_undo']) for (const sql of [`update attendance.${t} set received_at = now()`, `delete from attendance.${t}`, `truncate attendance.${t} cascade`]) {
    if (t === 'day_correction' && sql.startsWith('update')) continue
    await assert.rejects(d.owner.query(sql), /append-only/, sql)
  }
  await assert.rejects(d.owner.query('update attendance.day_correction set reason = $1', ['changed']), /append-only/)
})
test('the app’s own login can’t reach marks, health notes, guardians, dates of birth or photos', async () => {
  for (const sql of ['select health_problem from public.students', 'select * from public.students', 'select date_of_birth from public.students', 'select address from public.students', 'select * from public.guardians', 'select * from public.assessments', 'select * from public.student_photos', 'select * from public.app_secrets',
    'select * from public.audit_log', 'delete from attendance.movement', 'update attendance.day_correction set reason = $$x$$', `update public.students set name = 'x'`, `update public."user" set role = 'admin'`, 'insert into public.enrolments (student_id, class_id, academic_year) values (1,1,2027)']) await assert.rejects(db.query(sql), /permission denied/, sql)
})
void [answerFlag, countAsPresent, flagsFor]
