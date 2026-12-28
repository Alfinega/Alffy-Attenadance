import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getAuth } from '../src/lib/auth'
import { pool, UserError } from '../src/lib/db'
import { makeFirstAdmin, setupIsOpen } from '../src/lib/services/first-admin'
import { cleanUp, freshDatabase } from './helpers'

const d = await freshDatabase('att_t_first', { perClass: 1 }); cleanUp(d)
const db = pool(), CODE = 'only-for-tests-0123456789abcdef', good = { code: CODE, name: 'First Person', email: 'First@Example.test', password: 'a long enough password', again: 'a long enough password' }
const admins = async () => Number((await d.owner.query(`select count(*) n from public."user" where role = 'admin'`)).rows[0].n)

test('closed while an administrator exists, whatever code is given', async () => {
  process.env.SETUP_CODE = CODE; assert.equal(await setupIsOpen(db), false)
  await assert.rejects(makeFirstAdmin(db, good, 'a'), /closed/); await assert.rejects(db.query('select attendance.make_first_admin($1,$2,$3,$4)', ['0123456789abcdef', 'Someone', 'x@example.test', 'h'.repeat(80)]), /already an administrator/)
  await d.owner.query(`update public."user" set role = 'teacher' where role = 'admin'`)
})
test('closed when the site has no code, or a short one', async () => {
  for (const c of [undefined, '', '   ', 'short']) { if (c === undefined) delete process.env.SETUP_CODE; else process.env.SETUP_CODE = c; assert.equal(await setupIsOpen(db), false); await assert.rejects(makeFirstAdmin(db, { ...good, code: c ?? '' }, 'a'), /closed/) }
  process.env.SETUP_CODE = CODE; assert.equal(await setupIsOpen(db), true)
})
test('a stranger without the code gets nowhere, and is slowed down', async () => {
  for (let i = 0; i < 10; i++) await assert.rejects(makeFirstAdmin(db, { ...good, code: `guess ${i}` }, 'stranger'), /isn’t the set-up code/)
  await assert.rejects(makeFirstAdmin(db, good, 'stranger'), /Too many/); assert.equal(await admins(), 0)
})
test('weak or mistyped passwords are refused', async () => { await assert.rejects(makeFirstAdmin(db, { ...good, password: 'short', again: 'short' }, 'owner')); await assert.rejects(makeFirstAdmin(db, { ...good, again: 'different password' }, 'owner')); assert.equal(await admins(), 0) })
test('two presses at once make one administrator, who can sign in, and set-up closes', async () => {
  const r = await Promise.allSettled([makeFirstAdmin(db, good, 'owner'), makeFirstAdmin(db, { ...good, email: 'other@example.test' }, 'owner2')])
  assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1); assert.ok(r.every((x) => x.status === 'fulfilled' || x.reason instanceof UserError)); assert.equal(await admins(), 1); assert.equal(await setupIsOpen(db), false)
  const { email } = (await d.owner.query(`select email from public."user" where role = 'admin'`)).rows[0]
  const s = await (await getAuth()).api.signInEmail({ body: { email, password: good.password } }); assert.equal(s.user.email, email)
  assert.equal(Number((await d.owner.query(`select count(*) n from public.audit_log where action = 'attendance.first-admin'`)).rows[0].n), 1)
})
