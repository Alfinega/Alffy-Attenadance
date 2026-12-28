'use server'
import { revalidatePath } from 'next/cache'
import { headers } from 'next/headers'
import { redirect, unstable_rethrow } from 'next/navigation'
import { z } from 'zod'
import { actorFor } from '@/lib/access'
import { audit } from '@/lib/audit'
import { currentActor, getAuth } from '@/lib/auth'
import { one, pool, rows, tx, UserError } from '@/lib/db'
import { closedSchema, correctionSchema, coverSchema, daySchema, dutySchema, excuseSchema, firstMessage, followUpSchema, idSchema, passwordSchema, periodSchema, termSchema } from '@/lib/schemas'
import { addExcuse, answerFlag, correctDay, countAsPresent, withdrawExcuse } from '@/lib/services/days'
import { makeFirstAdmin } from '@/lib/services/first-admin'
import * as setup from '@/lib/services/setup'
import { readSettings } from '@/lib/settings'
import { dayOf } from '@/lib/time'

export type State = { ok?: string; error?: string } | null

/** Shows mistakes people can fix in plain words, and keeps everything else to the server log. */
async function run(work: () => Promise<string | void>): Promise<State> {
  try {
    const ok = await work()
    revalidatePath('/', 'layout')
    return { ok: ok ?? 'Saved' }
  } catch (e) {
    unstable_rethrow(e)
    if (e instanceof UserError) return { error: e.message }
    if (e instanceof z.ZodError) return { error: firstMessage(e) }
    console.error(e)
    return { error: 'That didn’t work and nothing was saved. Try again, and tell the digital manager if it keeps happening.' }
  }
}
const text = (f: FormData, key: string) => String(f.get(key) ?? '')
const fields = (f: FormData) => Object.fromEntries([...f].filter(([, v]) => typeof v === 'string'))
const rulesNow = async () => (await readSettings(pool())).rules

// Signing in and out. Accounts, and the count of wrong passwords, are shared with the biodata system.

const WINDOW = `interval '15 minutes'`, ACCOUNT = 8, NETWORK = 60 // a whole school shares one address
const INSIDE = ['/gate', '/lessons', '/']
const network = (h: Headers) => h.get('x-vercel-forwarded-for') ?? h.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'local'
export async function firstAdmin(_: State, f: FormData): Promise<State> {
  return run(async () => { await makeFirstAdmin(pool(), fields(f), network(await headers())); redirect('/sign-in') })
}
export async function signIn(_: State, f: FormData): Promise<State> {
  return run(async () => {
    const email = text(f, 'email').trim().toLowerCase().slice(0, 200), h = await headers(), db = pool()
    const keys = [`e:${email}`, `ip:${network(h)}`]
    const tried = await rows<{ key: string; failures: number }>(db, `select key, failures from public.sign_in_attempts where key = any($1) and window_start > now() - ${WINDOW}`, [keys])
    if (tried.some((t) => t.failures >= (t.key.startsWith('e:') ? ACCOUNT : NETWORK))) throw new UserError('Too many wrong passwords. Wait 15 minutes, or ask the digital manager to reset yours.')
    try {
      await (await getAuth()).api.signInEmail({ body: { email, password: text(f, 'password'), rememberMe: true }, headers: h })
    } catch (e) {
      if ((e as { body?: { code?: string } }).body?.code === 'BANNED_USER') throw new UserError('This account is switched off. Speak to the digital manager.')
      if (typeof (e as { statusCode?: number }).statusCode !== 'number') throw e
      await db.query(`insert into public.sign_in_attempts as s (key, failures, window_start) select unnest($1::text[]), 1, now() on conflict (key) do update set
        failures = case when s.window_start > now() - ${WINDOW} then s.failures + 1 else 1 end, window_start = case when s.window_start > now() - ${WINDOW} then s.window_start else now() end`, [keys])
      throw new UserError('That email and password don’t match an account.')
    }
    await db.query('delete from public.sign_in_attempts where key = $1', [keys[0]])
    await audit(db, { id: null, email }, 'sign-in')
    const next = text(f, 'next')
    redirect(INSIDE.includes(next) ? next : '/')
  })
}
export async function signOut() {
  await (await getAuth()).api.signOut({ headers: await headers() }).catch(() => null)
  redirect('/sign-in')
}
export async function changePassword(_: State, f: FormData): Promise<State> {
  return run(async () => {
    const actor = await currentActor()
    if (!actor) redirect('/sign-in')
    const next = passwordSchema.parse(f.get('next'))
    if (next !== f.get('again')) throw new UserError('The two new passwords don’t match.')
    if (next === f.get('current')) throw new UserError('Choose a password you haven’t used here before.')
    try { await (await getAuth()).api.changePassword({ body: { currentPassword: text(f, 'current'), newPassword: next, revokeOtherSessions: true }, headers: await headers() }) }
    catch { throw new UserError('Your current password isn’t right.') }
    await pool().query('update public.staff set must_change_password = false where user_id = $1', [actor.id])
    await audit(pool(), actor, 'change-password')
    redirect('/')
  })
}

// A learner's day

export async function correct(_: State, f: FormData) { return run(async () => { const a = await actorFor(), c = correctionSchema.parse(fields(f)), r = await rulesNow(); await tx((db) => correctDay(db, a, r, c)); return 'Corrected. The old record is kept below.' }) }
export async function excuse(_: State, f: FormData) { return run(async () => { const a = await actorFor(), e = excuseSchema.parse(fields(f)); await tx((db) => addExcuse(db, a, e)) }) }
export async function unexcuse(id: number, _: State) { return run(async () => { const a = await actorFor(); await tx((db) => withdrawExcuse(db, a, idSchema.parse(id))); return 'Withdrawn' }) }
export async function answer(_: State, f: FormData) { return run(async () => { const a = await actorFor(), x = followUpSchema.parse(fields(f)), r = await rulesNow(); await tx((db) => answerFlag(db, a, r, x)) }) }
export async function markPresent(studentId: number, day: string, _: State) { return run(async () => { const a = await actorFor(), r = await rulesNow(); await tx((db) => countAsPresent(db, a, r, idSchema.parse(studentId), daySchema.parse(day))); return 'Counted as present' }) }

// Setting up

export async function saveDecision(key: string, _: State, f: FormData) { return run(async () => { const a = await actorFor('decide'), d = setup.parseDecision(key, f.getAll('value')), r = await rulesNow(); await tx((db) => setup.decide(db, a, r, d.key, d.value, text(f, 'by'))) }) }
export async function saveTerm(_: State, f: FormData) { return run(async () => { const a = await actorFor('timetable'), t = termSchema.parse(fields(f)); await tx((db) => setup.saveTerm(db, a, t)) }) }
export async function closeDay(_: State, f: FormData) { return run(async () => { const a = await actorFor('timetable'), c = closedSchema.parse(fields(f)); await tx((db) => setup.closeDay(db, a, c)) }) }
export async function openDay(day: string, level: string, _: State) { return run(async () => { const a = await actorFor('timetable'); await tx((db) => setup.openDay(db, a, daySchema.parse(day), String(level))) }) }
export async function giveDuty(_: State, f: FormData) { return run(async () => { const a = await actorFor('manage'), d = dutySchema.parse(fields(f)); await tx((db) => setup.giveDuty(db, a, d)) }) }
export async function endDuty(id: number, _: State) { return run(async () => { const a = await actorFor('manage'); await tx((db) => setup.endDuty(db, a, idSchema.parse(id))); return 'Ended' }) }
export async function savePeriod(id: number | null, _: State, f: FormData) { return run(async () => { const a = await actorFor('timetable'), p = periodSchema.parse(fields(f)); await tx((db) => setup.savePeriod(db, a, id === null ? null : idSchema.parse(id), p)) }) }
export async function endPeriod(id: number, _: State) { return run(async () => { const a = await actorFor('timetable'); await tx((db) => setup.endPeriod(db, a, idSchema.parse(id))) }) }
export async function saveTimetable(classId: number, _: State, f: FormData) {
  return run(async () => {
    const a = await actorFor('timetable'), from = daySchema.parse(f.get('from') || dayOf())
    // Each cell is named cell/weekday/period/row, and holds subject/teacher.
    const want = [...f].flatMap(([k, v]) => { const m = /^cell\/([1-7])\/(\d+)\/\d+$/.exec(k), w = /^(\d+)\/(.+)$/.exec(String(v)); return m && w ? [{ weekday: Number(m[1]), period_id: Number(m[2]), subject_id: Number(w[1]), user_id: w[2]! }] : [] })
    const n = await tx((db) => setup.saveTimetable(db, a, idSchema.parse(classId), from, want))
    return n ? `Saved, ${n} ${n === 1 ? 'change' : 'changes'} from ${from}` : 'Nothing changed'
  })
}
export async function setCover(_: State, f: FormData) { return run(async () => { const a = await actorFor('timetable'), c = coverSchema.parse(fields(f)); await tx((db) => setup.setCover(db, a, c)); return c.user_id ? 'Cover set' : 'Cover removed' }) }
export async function saveChoice(classId: number, subjectId: number, year: number, _: State, f: FormData) { return run(async () => { const a = await actorFor('timetable'); await tx((db) => setup.saveChoice(db, a, idSchema.parse(classId), idSchema.parse(subjectId), idSchema.parse(year), f.getAll('takes').map(Number))) }) }
export async function issueCards(classId: number, _: State) {
  return run(async () => {
    const a = await actorFor('cards'), year = Number(dayOf().slice(0, 4)), list = await setup.cardsFor(pool(), idSchema.parse(classId), year)
    const n = await tx((db) => setup.issueCards(db, a, list.filter((c) => !c.code).map((c) => c.id)))
    return `${n} new ${n === 1 ? 'card' : 'cards'} ready to print`
  })
}
export async function replaceCard(studentId: number, _: State, f: FormData) {
  return run(async () => {
    const a = await actorFor('cards'); idSchema.parse(studentId)
    if (!(await one(pool(), 'select 1 from public.students where id = $1', [studentId]))) throw new UserError('That learner is no longer in the records.')
    await tx((db) => setup.replaceCard(db, a, studentId, text(f, 'reason'))); return 'The old card has stopped working. Print the new one.'
  })
}
