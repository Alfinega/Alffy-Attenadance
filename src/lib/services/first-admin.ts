import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import { hashPassword } from 'better-auth/crypto'
import { z } from 'zod'
import { isUniqueViolation, one, rows, UserError, type Db } from '../db'
import { passwordSchema } from '../schemas'

/** The set-up code lives only in the site's own settings (SETUP_CODE). Too short a code counts as none, so set-up stays shut. */
const setupCode = () => { const c = process.env.SETUP_CODE?.trim(); return c && c.length >= 24 ? c : null }
const same = (a: string, b: string) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest())

export const setupIsOpen = async (db: Db) => setupCode() !== null && (await one<{ open: boolean }>(db, 'select attendance.needs_first_admin() open'))!.open

const schema = z.object({
  code: z.string().trim().max(200), name: z.string().trim().min(2, 'Enter your name').max(100),
  email: z.email('Enter an email address').max(200).transform((e) => e.toLowerCase()), password: passwordSchema, again: z.string(),
}).refine((x) => x.password === x.again, 'The two passwords don’t match')

const TRIES = 10
/** Makes the first administrator, once. The database itself refuses a second one, even if two people press at the same moment. */
export async function makeFirstAdmin(db: Db, input: unknown, network: string) {
  const code = setupCode()
  if (!code || !(await setupIsOpen(db))) throw new UserError('Set-up is closed. Sign in instead.')
  const f = schema.parse(input), key = `setup:${network}`
  const tried = await rows<{ failures: number }>(db, `select failures from public.sign_in_attempts where key = $1 and window_start > now() - interval '15 minutes'`, [key])
  if ((tried[0]?.failures ?? 0) >= TRIES) throw new UserError('Too many wrong codes. Wait 15 minutes.')
  if (!same(f.code, code)) {
    await db.query(`insert into public.sign_in_attempts as s (key, failures, window_start) values ($1, 1, now()) on conflict (key) do update set
      failures = case when s.window_start > now() - interval '15 minutes' then s.failures + 1 else 1 end, window_start = case when s.window_start > now() - interval '15 minutes' then s.window_start else now() end`, [key])
    throw new UserError('That isn’t the set-up code.')
  }
  const hash = await hashPassword(f.password)
  try { await db.query('select attendance.make_first_admin($1, $2, $3, $4)', [randomUUID(), f.name, f.email, hash]) }
  catch (e) {
    if ((e as { code?: string }).code === '42501') throw new UserError('Set-up is closed. Sign in instead.')
    if (isUniqueViolation(e)) throw new UserError('That email already has an account.')
    throw e
  }
}
