// The whole system in a real browser, as each kind of person, on a throwaway local database, with the network failing on purpose.
// Run after `npm run build`:  npm run test:browser [folder for screenshots]
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { tmpdir } from 'node:os'
import chromium from '@sparticuz/chromium'
import puppeteer, { type Browser, type Page } from 'puppeteer-core'
import QRCode from 'qrcode'
import { readSheet } from 'read-excel-file/node'
import { dayOf, addDays } from '../src/lib/time'
import { freshDatabase } from './helpers'

const shots = process.argv[2], APP = 3207, PORT = 3208, base = `http://localhost:${PORT}`, today = dayOf()
const d = await freshDatabase('att_t_browser', { perClass: 12, history: 20 }), sql = async <T = Record<string, unknown>>(q: string, p: unknown[] = []) => (await d.owner.query(q, p)).rows as T[]
const count = async (q: string, p: unknown[] = []) => Number((await sql<{ n: number }>(q, p))[0]!.n)
// Make today a school day whatever the date and hour, with its lessons already begun, so this test doesn't depend on when it runs.
await sql(`insert into attendance.setting (key, value, decided_by) values ('week', '[1,2,3,4,5,6,7]', 'test'), ('late_after', '"00:00"', 'test'), ('leave_from', '"23:59"', 'test'), ('close_at', '"23:59"', 'test'), ('absent_after', '"00:00"', 'test')`)
const [east, west] = d.school.classes.map((c) => c.id) as [number, number]
for (const [i, p] of d.school.periods.entries()) await sql('update attendance.period set starts_at = $2::time, ends_at = $3::time where id = $1', [p, `00:0${i}`, `00:0${i + 1}`])
await sql('delete from attendance.timetable where weekday = extract(isodow from $1::date)', [today])
for (const [i, [user, sub]] of ([['maths', d.school.subject.Mathematics], ['physics', d.school.subject.Physics], ['maths', d.school.subject.Mathematics]] as const).entries()) await sql(`insert into attendance.timetable (class_id, subject_id, user_id, weekday, period_id, from_day, to_day) values ($1,$2,$3,extract(isodow from $4::date),$5,$4,$4)`, [east, sub, user, today, d.school.periods[i]])

const start = async () => {
  const p = spawn('node', ['node_modules/next/dist/bin/next', 'start', '-p', String(APP)], { env: { ...process.env, DATABASE_URL: d.url, APP_URL: base, PRACTICE_COPY: '1', SETUP_CODE: 'only-for-tests-0123456789abcdef', NODE_ENV: 'production' }, stdio: ['ignore', 'pipe', 'pipe'] })
  let log = ''; p.stdout.on('data', (x) => (log += x)); p.stderr.on('data', (x) => { log += x; if (process.env.SHOW) process.stderr.write(x) })
  for (let i = 0; i < 100 && !log.includes('Ready'); i++) await new Promise((r) => setTimeout(r, 100))
  assert.ok(log.includes('Ready'), log); return p
}
const app: ChildProcess = await start()
// Everything goes through this small relay, which can cut the line, lose an answer after the server has acted, or be slow.
let line: 'up' | 'down' | 'lose-answers' | 'slow' = 'up', lost = 0
const relay = http.createServer((req, res) => {
  if (process.env.SHOW && req.method === 'POST') console.log('in', req.url, line)
  if (line === 'down') return req.socket.destroy()
  const go = () => { const up = http.request({ port: APP, path: req.url, method: req.method, headers: req.headers }, (r) => {
    if (line === 'lose-answers' && req.method === 'POST') { r.resume(); r.on('end', () => { lost++; req.socket.destroy() }); return }
    if (process.env.SHOW && req.url!.startsWith('/api/')) { r.on('end', () => console.log(req.method, req.url, r.statusCode, JSON.stringify(req.headers['content-length']))) }
    res.writeHead(r.statusCode!, r.headers); r.pipe(res) }); up.on('error', (e) => { if (process.env.SHOW) console.log('relay', req.method, req.url, e.message); req.socket.destroy() }); req.pipe(up) }
  if (line === 'slow') setTimeout(go, 6000); else go()
}); await new Promise<void>((r) => relay.listen(PORT, r))

const launch = async (args: string[] = []) => puppeteer.launch({ executablePath: await chromium.executablePath(), args: [...chromium.args.filter((a) => !/single-process|no-zygote|disable-web-security|disable-site-isolation/.test(a)), '--no-sandbox', ...args], headless: 'shell' })
const browser = await launch(); let passed = 0, failed = 0; const noise: string[] = []
async function check(what: string, fn: () => Promise<unknown>) {
  try { await fn(); passed++; console.log(`ok    ${what}`) } catch (e) { failed++; console.log(`FAIL  ${what}\n      ${(e as Error).message.split('\n').slice(0, 8).join('\n      ')}`) }
}
async function person(b: Browser = browser, phone = false) {
  const p = await (await b.createBrowserContext()).newPage(); await p.setViewport(phone ? { width: 390, height: 800, isMobile: true, hasTouch: true } : { width: 1280, height: 850 })
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|ERR_|status of (401|404|422)/.test(m.text())) noise.push(`${p.url()}: ${m.text()}`) })
  p.on('pageerror', (e) => noise.push(`${p.url()}: ${(e as Error).message}`)); p.on('dialog', (x) => x.accept()); return p
}
// Loaded and awake: a press before React has started would be a plain form post, which is not what's being checked here.
const go = async (p: Page, path: string) => { await p.goto(base + path, { waitUntil: 'load' }); await p.waitForFunction(() => { const x = [...document.querySelectorAll('button, a')].at(-1); return !x || Object.keys(x).some((k) => k.startsWith('__react')) }, { timeout: 10000 }) }
const body = (p: Page) => p.evaluate(() => document.body.innerText)
const until = (p: Page, text: string, wait = 10000) => p.waitForFunction((t) => document.body.innerText.includes(t), { timeout: wait }, text).catch(async () => { throw new Error(`never saw “${text}”. Page says: ${(await body(p)).slice(0, 400)}`) })
const press = (p: Page, label: string) => p.waitForFunction((l) => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent!.trim() === l && x.checkVisibility() && !x.disabled); b?.click(); return !!b }, { timeout: 8000 }, label).catch(() => { throw new Error(`no button “${label}”`) })
const type = async (p: Page, form: Record<string, string>) => { for (const [n, v] of Object.entries(form)) { const el = await p.waitForSelector(`[name="${n}"]`); await el!.evaluate((e) => ((e as HTMLInputElement).value = '')); await el!.type(v) } }
const shoot = async (p: Page, name: string, full = true) => { if (shots) { mkdirSync(shots, { recursive: true }); await p.screenshot({ path: `${shots}/${name}.png`, fullPage: full }) } }
async function signIn(who: string, phone = false, path = '/', b = browser) { const p = await person(b, phone); await go(p, `/sign-in?next=${path}`); await type(p, { email: `${who}@example.test`, password: d.school.password }); await press(p, 'Sign in'); await p.waitForFunction(() => !location.pathname.startsWith('/sign-in'), { timeout: 10000 }); return p }
const status = (p: Page, path: string, init: object = {}) => p.evaluate(async (u, i) => (await fetch(u, { redirect: 'manual', ...i })).status, path, init)
const scan = async (p: Page, text: string) => { await p.focus('.scan input'); await p.keyboard.type(text); await p.keyboard.press('Enter') }
const card = async (id: number) => (await sql<{ code: string; name: string }>('select k.code, s.name from attendance.card k join students s on s.id = k.student_id where student_id = $1 and stopped_at is null', [id]))[0]!
const mine = d.school.learners.filter((l) => l.cls === east), dayS = mine.filter((l) => !l.boarder), boarders = mine.filter((l) => l.boarder), others = d.school.learners.filter((l) => l.cls === west && !l.boarder)
// The page can still say "sent" for an instant after a press, so wait for the database itself to agree, then check nothing more arrives.
const settles = async (get: () => Promise<number>, want: number) => { for (let i = 0; i < 50 && (await get()) < want; i++) await new Promise((r) => setTimeout(r, 200)); await new Promise((r) => setTimeout(r, 300)); assert.equal(await get(), want) }
const offlineReady = (p: Page) => until(p, 'Everything is sent')

await check('signed out: every page leads to sign-in, and devices and files are refused', async () => {
  for (const path of ['/', '/gate', '/lessons', `/classes/${east}`, `/learners/${mine[0]!.id}`, '/flags', '/registers', '/reports', '/reports/lessons', '/cards', `/cards/print?class=${east}`, '/timetable', '/setup', '/activity', `/paper?class=${east}`]) { const r = await fetch(base + path, { redirect: 'manual' }), t = await r.text(); assert.ok(r.status === 307 || /\/sign-in/.test(t), `${path} gave ${r.status}`); assert.ok(!t.includes('Sample'), path) }
  assert.equal((await fetch(`${base}/api/gate`)).status, 401); assert.equal((await fetch(`${base}/api/lessons`)).status, 401); assert.equal((await fetch(`${base}/reports/file`)).status, 404)
  assert.equal((await fetch(`${base}/api/gate`, { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } })).status, 403); assert.equal((await fetch(`${base}/api/auth/sign-up/email`, { method: 'POST' })).status, 404)
})
await check('the first administrator’s page is shut once there is one', async () => { assert.equal((await fetch(`${base}/first-admin`)).status, 404); assert.ok(!(await (await fetch(`${base}/sign-in`)).text()).includes('/first-admin')) })
await check('security headers', async () => { const h = (await fetch(`${base}/sign-in`)).headers; assert.match(h.get('content-security-policy')!, /nonce-.*frame-ancestors 'none'/); assert.equal(h.get('cache-control'), 'no-store'); assert.match(h.get('permissions-policy')!, /camera=\(self\), microphone=\(\), geolocation=\(\)/) })
await check('wrong passwords: a plain message, then a pause', async () => { const p = await person(); await go(p, '/sign-in'); for (let i = 0; i < 8; i++) { await type(p, { email: 'nobody@example.test', password: `wrong password ${i}` }); await press(p, 'Sign in'); await until(p, 'don’t match'); } await type(p, { email: 'nobody@example.test', password: 'again' }); await press(p, 'Sign in'); await until(p, 'Wait 15 minutes'); await p.close() })

const gate = await signIn('gate')
await check('gate staff land on the gate, and nothing else opens', async () => { await until(gate, 'Ready for arrivals'); assert.ok(gate.url().endsWith('/gate')); for (const path of [`/classes/${east}`, `/learners/${mine[0]!.id}`, '/reports', '/cards', '/timetable', '/setup', '/activity', `/paper?class=${east}`, '/reports/file']) assert.equal(await status(gate, path), 404, path) })
await check('scan a card: name, class and time on the screen, stored once', async () => {
  await offlineReady(gate); const c = await card(dayS[0]!.id); await scan(gate, c.code); await until(gate, c.name); await until(gate, 'Signed in'); await shoot(gate, '01-gate-arrival', false); await offlineReady(gate)
  await settles(() => count('select count(*) n from attendance.movement where day = $1 and student_id = $2', [today, dayS[0]!.id]), 1)
  await scan(gate, c.code); await until(gate, 'Already signed in'); await settles(() => count('select count(*) n from attendance.movement where day = $1', [today]), 1)
})
await check('a card typed with dashes, an unknown card, and finding someone by name', async () => {
  const c = await card(dayS[1]!.id); await scan(gate, c.code.toLowerCase().match(/.{4}/g)!.join('-')); await until(gate, c.name); await scan(gate, '000000000000'); await until(gate, 'Card not known')
  const n = await card(dayS[2]!.id); await gate.focus('.scan input'); await gate.keyboard.type(n.name.split(' ').slice(0, 2).join(' ')); await gate.waitForSelector('.found button'); await shoot(gate, '02-gate-search', false); await gate.click('.found button'); await until(gate, n.name); await until(gate, 'Signed in')
})
await check('undo takes a mistake back and keeps it in the history', async () => { const c = await card(dayS[3]!.id); await scan(gate, c.code); await until(gate, c.name); await press(gate, 'Undo'); await until(gate, 'Undone'); await offlineReady(gate); await settles(() => count('select count(*) n from attendance.movement_undo'), 1) })
await check('the line is cut: marks carry on, and the page opens again from the device', async () => {
  line = 'down'
  for (const l of others.slice(0, 5)) { const c = await card(l.id); await scan(gate, c.code); await until(gate, c.name); await until(gate, 'Signed in') }
  await until(gate, 'No connection. 5 records kept on this device'); await shoot(gate, '03-gate-no-network', false)
  await gate.goto(`${base}/gate`, { waitUntil: 'domcontentloaded' }); await until(gate, '5 records kept', 15000)
  const c = await card(others[5]!.id); await scan(gate, c.code); await until(gate, c.name); await scan(gate, (await card(others[0]!.id)).code); await until(gate, 'Already signed in')
  await until(gate, '6 records kept'); await settles(() => count('select count(*) n from attendance.movement where day = $1 and student_id = any($2::int[])', [today, others.map((o) => o.id)]), 0)
})
await check('signing out is refused while marks are waiting', async () => { await gate.evaluate(() => ([...document.querySelectorAll('.bar button')].at(-1) as HTMLElement).click()); await until(gate, 'still on this device') })
await check('answers get lost after the server stored them: sent again, stored once', async () => { line = 'lose-answers'; const from = lost; for (let i = 0; i < 40 && lost < from + 2; i++) await new Promise((r) => setTimeout(r, 1000)); assert.ok(lost >= from + 2, `only ${lost - from} answers lost`); line = 'up'; await until(gate, 'Everything is sent', 20000); await settles(() => count('select count(*) n from attendance.movement where day = $1 and student_id = any($2::int[])', [today, others.map((o) => o.id)]), 6) })
await check('a very slow line opens the gate from the device in a few seconds', async () => { line = 'slow'; const t = Date.now(); await gate.goto(`${base}/gate`, { waitUntil: 'domcontentloaded' }); await until(gate, 'Ready for arrivals', 6000); const took = Date.now() - t; assert.ok(took < 6000, `${took} ms`); line = 'up'; await until(gate, 'Everything is sent', 20000) })
await check('leaving early asks why and who allowed it', async () => {
  await press(gate, 'Leaving'); const c = await card(dayS[0]!.id); await scan(gate, c.code); await until(gate, 'is leaving before'); await gate.click('input[value="Appointment"]'); await type(gate, { approved_by: 'Test Director' }); await shoot(gate, '04-gate-early-leave', false); await press(gate, 'Sign out'); await until(gate, 'Signed out'); await offlineReady(gate)
  assert.deepEqual(await sql(`select reason, approved_by from attendance.movement where direction = 'out' and day = $1`, [today]), [{ reason: 'Appointment', approved_by: 'Test Director' }]); await press(gate, 'Arriving')
})
await check('what the device keeps: no more than names, classes, numbers and codes, and nothing in the stored page', async () => {
  const kept = await gate.evaluate(async () => { const db = await new Promise<IDBDatabase>((r) => { const o = indexedDB.open('attendance'); o.onsuccess = () => r(o.result) }); const g = await new Promise<{ roster: object[] }>((r) => { const q = db.transaction('cache').objectStore('cache').get('gate'); q.onsuccess = () => r(q.result) }); const c = await caches.open('attendance-shell-v1'), html = await (await c.match('/gate'))!.text(); return { keys: Object.keys(g.roster[0]!), sample: html.includes('Sample') } })
  assert.deepEqual(kept.keys.sort(), ['boarder', 'cls', 'code', 'id', 'name', 'no']); assert.equal(kept.sample, false)
})

const maths = await signIn('maths', true, '/lessons')
const lessonRow = (p: Page, text: string) => p.evaluate((t) => { const b = [...document.querySelectorAll<HTMLButtonElement>('button.lesson')].find((x) => x.innerText.includes(t)); if (!b) throw new Error(`no lesson ${t}`); b.click() }, text)
const markOne = (p: Page, name: string, what: string) => p.evaluate((n, w) => { const li = [...document.querySelectorAll('.marks li')].find((x) => x.textContent!.includes(n))!; ([...li.querySelectorAll('button')].find((b) => b.textContent === w) as HTMLElement).click() }, name, what)
const nameOf = async (id: number) => (await card(id)).name
await check('a teacher on a phone takes a register with the line cut', async () => {
  await until(maths, 'Today’s lessons'); await offlineReady(maths); await shoot(maths, '05-teacher-lessons', false); line = 'down'
  await maths.goto(`${base}/lessons`, { waitUntil: 'domcontentloaded' }); await until(maths, 'Period 1', 15000); await lessonRow(maths, 'Period 1'); await until(maths, '12 not marked'); await press(maths, 'Save register'); await until(maths, 'aren’t marked yet')
  await markOne(maths, await nameOf(dayS[1]!.id), 'Away'); await markOne(maths, await nameOf(dayS[2]!.id), 'Late'); await shoot(maths, '06-teacher-register', false)
  await maths.goto(`${base}/lessons`, { waitUntil: 'domcontentloaded' }); await until(maths, 'Period 1', 15000); await lessonRow(maths, 'Period 1'); await until(maths, '10 not marked') // the half-done register survived
  await press(maths, 'Mark the rest as here'); await press(maths, 'Save register'); await until(maths, 'Register saved on this phone'); await until(maths, 'Waiting to send'); assert.equal(await count('select count(*) n from attendance.lesson where day = $1', [today]), 0)
  line = 'up'; await maths.evaluate(() => dispatchEvent(new Event('online'))); await offlineReady(maths); await until(maths, 'Taken at'); assert.deepEqual(await sql(`select m.status, count(*)::int n from attendance.lesson l join attendance.register_mark m on m.register_id = l.register_id where l.day = $1 group by 1 order by 1`, [today]), [{ status: 'absent', n: 1 }, { status: 'late', n: 1 }, { status: 'present', n: 10 }])
})
const director = await signIn('director')
await check('two people save the same register: the second is told, and chooses', async () => {
  await maths.setOfflineMode(true); await lessonRow(maths, 'Period 3'); await until(maths, '12 not marked'); await press(maths, 'Mark the rest as here'); await press(maths, 'Save register'); await until(maths, 'Waiting to send')
  await go(director, `/lessons?day=${today}&period=${d.school.periods[2]}&class=${east}&subject=${d.school.subject.Mathematics}`); await until(director, '12 not marked'); await press(director, 'Mark the rest as here'); await press(director, 'Save register'); await offlineReady(director)
  const saved = () => count('select count(*) n from attendance.register r join attendance.lesson l on l.id = r.lesson_id where l.day = $1 and l.period_id = $2', [today, d.school.periods[2]])
  await settles(saved, 1); await maths.setOfflineMode(false); await until(maths, 'Not accepted', 15000); await until(maths, 'Test Director saved this register'); assert.equal(await saved(), 1); await shoot(maths, '07-teacher-clash', false)
  await press(maths, 'Use mine instead'); await offlineReady(maths); await settles(saved, 2)
})
await check('a subject teacher can’t open learners, reports or other classes’ registers', async () => { for (const path of [`/classes/${east}`, `/learners/${mine[0]!.id}`, '/cards', '/setup', '/reports/file', '/activity', '/timetable']) assert.equal(await status(maths, path), 404, path); const r = await maths.evaluate(async (e) => { const x = await (await fetch('/api/lessons')).json(); return { lists: Object.keys(x.lists), e } }, east); assert.equal(r.lists.length, 2); assert.equal(await status(maths, '/api/gate'), 422) })

const ct = await signIn('classteacher', true, '/lessons')
await check('the class teacher calls the boarders’ roll', async () => { await until(ct, 'Morning roll call'); await lessonRow(ct, 'Morning roll call'); await until(ct, `${boarders.length} not marked`); await markOne(ct, await nameOf(boarders[0]!.id), 'Away'); await press(ct, 'Mark the rest as here'); await shoot(ct, '08-roll-call', false); await press(ct, 'Save roll call'); await until(ct, 'Everything is sent'); await settles(() => count(`select count(*) n from attendance.movement where source = 'roll_call' and day = $1`, [today]), boarders.length - 1) })
await ct.setViewport({ width: 1280, height: 850 })
await check('the class page shows the day beside the lessons', async () => { await go(ct, `/classes/${east}`); await until(ct, 'S1 East'); const t = await body(ct); assert.match(t, /Early Appointment/); assert.match(t, /Absent/); assert.match(t, /roll call/); await shoot(ct, '09-class-day'); assert.equal(await status(ct, `/classes/${west}`), 404); assert.equal(await status(ct, `/learners/${others[0]!.id}`), 404); assert.equal(await status(ct, `/reports/file?class=${west}`), 404); assert.equal(await status(ct, '/reports/file'), 404) })
await check('a correction needs a reason, and the history shows both', async () => {
  const s = boarders[0]!.id; await go(ct, `/learners/${s}`); await ct.evaluate(() => document.querySelectorAll('details').forEach((x) => (x.open = true))); await ct.select('[name=status]', 'present'); await type(ct, { reason: 'x' }); await press(ct, 'Save correction'); await until(ct, 'Say why'); await type(ct, { reason: 'Was in the sickbay' }); await press(ct, 'Save correction'); await until(ct, 'Corrected. The old record'); await until(ct, 'Corrected to present'); await shoot(ct, '10-learner')
  await settles(() => count('select count(*) n from attendance.day_correction where student_id = $1', [s]), 1)
})
await check('a reason for being away', async () => { const s = dayS[4]!.id; await go(ct, `/learners/${s}`); await ct.evaluate(() => document.querySelectorAll('details').forEach((x) => (x.open = true))); await ct.select('[name=kind]', 'family'); await press(ct, 'Save reason'); await until(ct, 'Excused') })
await check('follow up: a learner in class with no arrival is counted as present; a missed lesson is answered', async () => {
  await go(ct, `/flags?from=${today}&to=${today}`); await until(ct, 'no arrival was recorded'); await shoot(ct, '11-follow-up'); const before = (await ct.$$('.flag')).length; await press(ct, 'Count as present'); await ct.waitForFunction((n) => document.querySelectorAll('.flag').length < n, { timeout: 8000 }, before)
  await go(ct, `/flags?from=${addDays(today, -20)}&to=${today}`); await until(ct, 'At school, but marked away'); const ok = await ct.evaluate(() => { const f = [...document.querySelectorAll('.flag')].find((x) => x.textContent!.includes('At school, but'))!; (f.querySelector('[name=note]') as HTMLInputElement).value = 'Was with the nurse'; (f.querySelector('form.answer') as HTMLFormElement).requestSubmit(); return true }); assert.ok(ok); await until(ct, 'Was with the nurse')
})
const download = (p: Page, path: string) => p.evaluate(async (u) => { const r = await fetch(u); return { status: r.status, name: r.headers.get('content-disposition'), data: Array.from(new Uint8Array(await r.arrayBuffer())) } }, path)
await check('the class teacher’s report and Excel file', async () => { await go(ct, '/reports'); await until(ct, 'S1 East attendance'); await shoot(ct, '12-class-report'); const f = await download(ct, `/reports/file?class=${east}`); assert.equal(f.status, 200); assert.match(f.name!, /\.xlsx/); const rows = await readSheet(Buffer.from(f.data), 'Learners'); assert.equal(rows.length, 13); if (shots) writeFileSync(`${shots}/example.xlsx`, Buffer.from(f.data)) })
const principal = await signIn('principal')
await check('the Principal sees the whole school, can’t correct a day, can record a decision', async () => {
  await until(principal, 'S1 West'); await shoot(principal, '13-principal-today'); await go(principal, '/reports'); await until(principal, 'School attendance'); await until(principal, 'Girls and boys'); await shoot(principal, '14-school-report'); await go(principal, `/learners/${mine[0]!.id}`); assert.ok(!(await body(principal)).includes('Correct this day'))
  await go(principal, '/setup'); await until(principal, 'Not decided'); await shoot(principal, '15-decisions'); await principal.evaluate(() => { const s = [...document.querySelectorAll('.decision')].find((x) => x.textContent!.includes('absences in a row'))!; s.querySelector('details')!.open = true; const f = s.querySelector('form')!; (f.elements.namedItem('value') as HTMLInputElement).value = '4'; (f.elements.namedItem('by') as HTMLInputElement).value = 'Made-up meeting'; f.requestSubmit() }); await until(principal, 'Made-up meeting'); assert.equal((await sql(`select value from attendance.setting where key = 'warn_days'`))[0]!.value, 4); assert.equal(await status(principal, '/activity'), 404); assert.equal(await status(principal, '/cards'), 404)
})
await check('a head of department sees their subject only', async () => { await go(maths, '/reports/lessons'); await until(maths, 'Mathematics'); const t = await body(maths); assert.ok(!t.includes('Physics')); await maths.setViewport({ width: 1280, height: 850 }); await shoot(maths, '16-department'); const f = await download(maths, '/reports/file?kind=lessons'); const rows = await readSheet(Buffer.from(f.data), 'Registers'); assert.ok(rows.slice(1).every((r) => r[0] === 'Mathematics')) })
const manager = await signIn('manager')
await check('the digital manager: every page opens', async () => { for (const path of ['/', '/gate', '/lessons', `/classes/${east}`, `/learners/${mine[0]!.id}`, '/flags', '/registers', '/reports', '/reports/lessons', '/cards', `/cards/print?class=${east}`, '/timetable', `/timetable/${east}`, '/setup', '/activity', `/paper?class=${east}`]) assert.equal(await status(manager, path), 200, path) })
await check('a lost card is stopped and the gate turns it away', async () => { const old = (await card(dayS[1]!.id)).code; await go(manager, `/cards?class=${east}`); await manager.evaluate((n) => { const tr = [...document.querySelectorAll('tr')].find((x) => x.textContent!.includes(n))!; tr.querySelector('details')!.open = true; (tr.querySelector('form input') as HTMLInputElement).value = 'Lost'; tr.querySelector('form')!.requestSubmit() }, await nameOf(dayS[1]!.id)); await until(manager, 'has stopped working'); await gate.goto(`${base}/gate`); await offlineReady(gate); await scan(gate, old); await until(gate, 'Card not known') })
await check('cards and the paper sheet print to PDF', async () => { await go(manager, `/cards/print?class=${east}`); await shoot(manager, '17-cards'); const a = await manager.pdf({ preferCSSPageSize: true }); assert.ok(a.length > 10000); if (shots) writeFileSync(`${shots}/cards.pdf`, a); await go(manager, `/paper?class=${east}`); const b = await manager.pdf({ preferCSSPageSize: true }); assert.ok(b.length > 5000); if (shots) writeFileSync(`${shots}/paper.pdf`, b) })
await check('a timetable change and a cover', async () => { await go(manager, `/timetable/${west}`); await shoot(manager, '18-timetable'); await press(manager, 'Save timetable'); await until(manager, 'Nothing changed'); await go(manager, '/registers'); await until(manager, 'taken so far'); await shoot(manager, '19-registers'); await manager.evaluate(() => { const s = [...document.querySelectorAll('details')].find((x) => x.textContent!.includes('Cover'))!; s.open = true; (s.querySelector('select') as HTMLSelectElement).value = 'english'; s.querySelector('form')!.requestSubmit() }); await until(manager, 'for Test Physics') })
await check('the activity log names corrections and downloads', async () => { await go(manager, '/activity'); const t = await body(manager); for (const w of ['day.correct', 'export', 'card.replace', 'setting', 'sign-in']) assert.ok(t.includes(w), w) })
await check('signing out without a network is refused, and the gate still works', async () => { await gate.setOfflineMode(true); await gate.evaluate(() => ([...document.querySelectorAll('.bar button')].at(-1) as HTMLElement).click()); await until(gate, 'can’t sign out yet'); await scan(gate, (await card(others[1]!.id)).code); await until(gate, 'Already signed in'); await gate.setOfflineMode(false) })
await check('signing out empties the learner list from the device', async () => { await gate.evaluate(() => ([...document.querySelectorAll('.bar button')].at(-1) as HTMLElement).click()); await gate.waitForFunction(() => location.pathname === '/sign-in', { timeout: 8000 }); const left = await gate.evaluate(async () => { const db = await new Promise<IDBDatabase>((r) => { const o = indexedDB.open('attendance'); o.onsuccess = () => r(o.result) }); return new Promise((r) => { const q = db.transaction('cache').objectStore('cache').getAllKeys(); q.onsuccess = () => r(q.result) }) }); assert.deepEqual(left, []) })
await check('a request from another site is refused', async () => { assert.equal((await fetch(`${base}/api/gate`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://elsewhere.example', cookie: (await manager.cookies()).map((c) => `${c.name}=${c.value}`).join('; ') }, body: JSON.stringify({ device: 'x', items: [{}] }) })).status, 403) })

await check('the camera reads a printed card', async () => {
  // A made-up camera that shows one learner's QR code.
  const c = await card(dayS[5]!.id), m = QRCode.create(c.code, { errorCorrectionLevel: 'M' }).modules, W = 640, H = 480, cell = 10, x0 = (W - m.size * cell) >> 1, y0 = (H - m.size * cell) >> 1, y = Buffer.alloc(W * H, 235)
  for (let r = 0; r < m.size; r++) for (let k = 0; k < m.size; k++) if (m.get(r, k)) for (let i = 0; i < cell; i++) y.fill(16, (y0 + r * cell + i) * W + x0 + k * cell, (y0 + r * cell + i) * W + x0 + (k + 1) * cell)
  const file = `${tmpdir()}/card.y4m`; writeFileSync(file, Buffer.concat([Buffer.from(`YUV4MPEG2 W${W} H${H} F10:1 Ip A1:1 C420jpeg\n`), ...Array.from({ length: 5 }, () => Buffer.concat([Buffer.from('FRAME\n'), y, Buffer.alloc((W * H) / 2, 128)]))]))
  const b = await launch(['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${file}`])
  try { const p = await signIn('gate2', false, '/gate', b); await until(p, 'Ready for arrivals'); await press(p, 'Use camera'); await until(p, c.name, 15000); await shoot(p, '20-gate-camera', false); await until(p, 'Everything is sent', 15000); await settles(() => count('select count(*) n from attendance.movement where student_id = $1 and day = $2 and taken_by = $3', [dayS[5]!.id, today, 'gate2']), 1) } finally { await b.close() }
})
await check('with no administrator, the owner makes one with the set-up code, and the page shuts', async () => {
  await sql(`update public."user" set role = 'teacher' where role = 'admin'`); const p = await person(); await go(p, '/sign-in'); await until(p, 'Create the first administrator'); await go(p, '/first-admin')
  const f = { code: 'wrong', name: 'First Person', email: 'first@example.test', password: 'a long enough password', again: 'a long enough password' }; await type(p, f); await press(p, 'Create my account'); await until(p, 'isn’t the set-up code'); await shoot(p, '21-first-admin', false)
  await type(p, { code: 'only-for-tests-0123456789abcdef' }); await press(p, 'Create my account'); await p.waitForFunction(() => location.pathname === '/sign-in', { timeout: 10000 }); await go(p, '/sign-in'); await type(p, { email: f.email, password: f.password }); await press(p, 'Sign in'); await until(p, 'First Person'); assert.equal(await status(p, '/first-admin'), 404)
})
await check('no errors in any page', async () => assert.deepEqual([...new Set(noise)], []))

console.log(`\n${passed} passed, ${failed} failed`)
await browser.close(); relay.close(); relay.closeAllConnections(); app.kill(); await new Promise((r) => app.once('exit', r)); await d.close(); process.exit(failed ? 1 : 0)
