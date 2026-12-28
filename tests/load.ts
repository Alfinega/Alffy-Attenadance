// Full school size: 24 classes of 42, a 60 day term with every register taken, then a busy morning on a line that loses answers.
// Run after `npm run build`:  npx tsx tests/load.ts
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { addDays, at, dayOf } from '../src/lib/time'
import { freshDatabase } from './helpers'

const PORT = 3211, base = `http://localhost:${PORT}`, today = dayOf(), t0 = Date.now()
const d = await freshDatabase('att_t_load', { perClass: 42, levels: ['S1', 'S2', 'S3', 'S4', 'S5', 'S6'], streams: ['A', 'B', 'C', 'D'], history: 60 }), q = (s: string, p: unknown[] = []) => d.owner.query(s, p)
await q(`insert into attendance.setting (key, value, decided_by) values ('late_after', '"23:59"', 'test'), ('leave_from', '"00:00"', 'test'), ('close_at', '"23:59"', 'test')`)
// Classes four to twenty-four get their own teacher, a timetable and a term of registers.
await q(`insert into public."user" (id, name, email, "emailVerified", role) select 't'||id, 'Test T'||id, 't'||id||'@example.test', false, 'teacher' from public.classes`)
await q(`insert into public.account (id, "accountId", "providerId", "userId", password, "updatedAt") select 'a-t'||c.id, 't'||c.id, 'credential', 't'||c.id, (select password from public.account where "userId" = 'maths'), now() from public.classes c`)
await q(`insert into public.staff (user_id, initials) select 't'||id, 'T'||id from public.classes`)
const rest = d.school.classes.slice(3).map((c) => c.id), maths = d.school.subject.Mathematics
await q(`insert into public.teaching (user_id, class_id, subject_id, academic_year) select 't'||c, c, $2, $3 from unnest($1::int[]) c`, [rest, maths, Number(today.slice(0, 4))])
await q(`insert into attendance.timetable (class_id, subject_id, user_id, weekday, period_id, from_day, to_day) select c, $2, 't'||c, w, p.id, $3, $4 from unnest($1::int[]) c, generate_series(1,7) w, attendance.period p`, [rest, maths, addDays(today, -60), `${today.slice(0, 4)}-12-31`])
const c = await d.owner.connect()
try {
  await c.query('begin')
  await c.query(`create temp table l0 on commit drop as select md5(random()::text || clock_timestamp()::text)::uuid rid, g::date as day, p.id pid, c, p.starts_at s, p.ends_at e from generate_series($2::date, $3::date, '1 day') g, attendance.period p, unnest($1::int[]) c where extract(isodow from g) < 6`, [rest, addDays(today, -60), addDays(today, -1)])
  await c.query(`insert into attendance.lesson (day, period_id, class_id, subject_id, starts_at, ends_at, state, register_id) select day, pid, c, $1, (day + s) at time zone 'Africa/Kampala', (day + e) at time zone 'Africa/Kampala', 'taken', rid from l0`, [maths])
  await c.query(`insert into attendance.register (id, lesson_id, state, at, received_at, taken_by, device) select rid, l.id, 'taken', l.starts_at, l.starts_at, 't'||l0.c, 'load' from l0 join attendance.lesson l on l.register_id = l0.rid`)
  await c.query(`insert into attendance.register_mark (register_id, student_id, status) select rid, e.student_id, case when random() < 0.05 then 'absent' else 'present' end from l0 join public.enrolments e on e.class_id = l0.c`)
  await c.query('commit')
} finally { c.release() }
await q('vacuum analyze')
const n = async (s: string, p: unknown[] = []) => Number((await q(s, p)).rows[0].n)
console.log(`${d.school.learners.length} learners, ${await n('select count(*) n from attendance.movement')} gate marks, ${await n('select count(*) n from attendance.lesson')} registers, ${await n('select count(*) n from attendance.register_mark')} register marks, made in ${Math.round((Date.now() - t0) / 1000)} s`)

process.env.APP_URL = base
const { getAuth } = await import('../src/lib/auth'), auth = await getAuth()
const cookie = async (id: string) => (await auth.api.signInEmail({ body: { email: `${id}@example.test`, password: d.school.password }, asResponse: true })).headers.getSetCookie().map((x) => x.split(';')[0]).join('; ')
const app = spawn('node', ['node_modules/next/dist/bin/next', 'start', '-p', String(PORT)], { env: { ...process.env, DATABASE_URL: d.url, APP_URL: base, NODE_ENV: 'production' }, stdio: ['ignore', 'pipe', 'inherit'] })
process.on('exit', () => app.kill())
await new Promise<void>((r) => app.stdout.on('data', (x) => String(x).includes('Ready') && r()))
const manager = await cookie('manager'), gate = await cookie('gate'), took: Record<string, number[]> = {}
const get = async (name: string, path: string, who: string, limit: number) => { for (let i = 0; i < 4; i++) { const t = performance.now(), r = await fetch(base + path, { headers: { cookie: who } }), b = await r.arrayBuffer(); assert.equal(r.status, 200, path); if (i) (took[name] ??= []).push(performance.now() - t); if (i === 3) { const best = took[name]!.sort((a, b) => a - b)[1]!; console.log(`${best > limit ? 'SLOW ' : 'ok   '} ${name}: ${Math.round(best)} ms, ${Math.round(b.byteLength / 1024)} KB`); if (best > limit) process.exitCode = 1 } } }
const first = d.school.classes[3]!.id
await get('today, whole school', '/', manager, 1500); await get('gate list for a tablet', '/api/gate', gate, 1000); await get('one class, one day', `/classes/${first}`, manager, 1000); await get('one learner, whole term', `/learners/${d.school.learners[200]!.id}`, manager, 1000)
await get('follow up', '/flags', manager, 2000); await get('registers', '/registers', manager, 1000); await get('class report, whole term', `/reports?class=${first}`, manager, 1500); await get('school report, whole term', '/reports', manager, 5000); await get('lesson report, whole term', '/reports/lessons', manager, 5000); await get('school Excel file', '/reports/file', manager, 8000); await get('a teacher’s lessons', '/api/lessons', await cookie(`t${first}`), 1000)

// The busy morning: four devices scan every day scholar, one in ten twice, while 21 teachers save registers. One answer in four is lost, so batches go again.
const day = d.school.learners.filter((l) => !l.boarder), before = await n('select count(*) n from attendance.movement where day = $1', [today]), lat: number[] = []
let again = 0, busy = 0
const post = async (path: string, who: string, body: unknown): Promise<Record<string, unknown>> => { for (;;) { const t = performance.now(), r = await fetch(base + path, { method: 'POST', headers: { cookie: who, origin: base, 'content-type': 'application/json' }, body: JSON.stringify(body) }), j = await r.json(); lat.push(performance.now() - t)
  // The server says it can't just now: a device keeps its marks, waits and sends them again.
  if (r.status >= 500) { busy++; await new Promise((x) => setTimeout(x, 1000 + Math.random() * 2000)); continue }
  assert.ok(r.status === 200, `${r.status} ${JSON.stringify(j)}`); if (Math.random() < 0.25) { again++; continue } return j as Record<string, unknown> } }
const mark = (id: number) => ({ type: 'mark', id: randomUUID(), student_id: id, direction: 'in', at: new Date(Date.now() - 1000).toISOString(), source: 'card', reason: null, approved_by: null, taken_by: 'gate' })
const s0 = performance.now(), periods = d.school.periods
const gates = [0, 1, 2, 3].map(async (k) => { const mine = day.filter((_, i) => i % 4 === k || i % 10 === k); for (let i = 0; i < mine.length; i += 5) { const r = await post('/api/gate', gate, { device: `tablet-${k}`, items: mine.slice(i, i + 5).map((l) => mark(l.id)) }) as { receipts: { ok: boolean }[] }; assert.ok(r.receipts.every((x) => x.ok), JSON.stringify(r.receipts)) } })
const now = Date.now(), past = periods.filter((_, i) => at(today, ['08:00', '08:40', '09:20', '10:30', '11:10', '11:50', '14:00', '14:40'][i]!).getTime() < now)
const teachers = rest.map(async (cls) => { const who = await cookie(`t${cls}`); for (const p of past) { const r = await post('/api/lessons', who, { id: randomUUID(), day: today, period_id: p, class_id: cls, subject_id: maths, state: 'taken', reason: null, seen: null, at: new Date().toISOString(), device: 'phone', taken_by: `t${cls}`, marks: d.school.learners.filter((l) => l.cls === cls).map((l) => ({ student_id: l.id, status: 'present' })) }) as { ok: boolean }; assert.ok(r.ok, JSON.stringify(r)) } })
await Promise.all([...gates, ...teachers])
lat.sort((a, b) => a - b)
console.log(`busy morning: ${lat.length} sends in ${((performance.now() - s0) / 1000).toFixed(1)} s, ${again} answers lost and sent again, ${busy} told to wait. Half answered within ${Math.round(lat[lat.length >> 1]!)} ms, 95 in 100 within ${Math.round(lat[Math.floor(lat.length * 0.95)]!)} ms, slowest ${Math.round(lat.at(-1)!)} ms`)
assert.equal(before, 0); assert.equal(await n('select count(distinct student_id) n from attendance.movement where day = $1', [today]), day.length)
const doubled = await n('select count(*) n from (select student_id from attendance.movement where day = $1 group by student_id having count(*) > 1) x', [today]), arrivals = await n(`select count(*) n from public.classes c cross join lateral attendance.days($1, $1, $2::jsonb, c.id, null, now()) d where d.arrived_at is not null`, [today, JSON.stringify((await (await import('../src/lib/settings')).getSettings()).rules)])
console.log(`ok    all ${day.length} learners signed in; ${doubled} scanned on two devices, each counted once (${arrivals} arrivals)`); assert.equal(arrivals, day.length)
assert.equal(await n('select count(*) n from attendance.lesson where day = $1', [today]), rest.length * past.length); console.log(`ok    all ${rest.length * past.length} registers stored once`)
await get('today, after the rush', '/', manager, 1500)
app.kill(); await new Promise((r) => app.once('exit', r)); await d.close(); console.log(`done in ${Math.round((Date.now() - t0) / 1000)} s`); process.exit()
