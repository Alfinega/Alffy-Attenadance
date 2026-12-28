import { handle } from '@/lib/api'
import { isUniqueViolation, pool, tx } from '@/lib/db'
import { registerSchema } from '@/lib/schemas'
import { lessonsSnapshot, saveRegister } from '@/lib/services/lessons'
import { getSettings } from '@/lib/settings'
import { dayOf, isDay } from '@/lib/time'

export const GET = (request: Request) => handle(request, async (actor) => {
  const q = new URL(request.url).searchParams, day = isDay(q.get('day')) ? q.get('day')! : dayOf()
  const [period_id, class_id, subject_id] = ['period', 'class', 'subject'].map((k) => Number(q.get(k))) as [number, number, number]
  const open = [period_id, class_id, subject_id].every((n) => Number.isInteger(n) && n > 0 && n < 2 ** 31) ? { day, period_id, class_id, subject_id } : undefined
  return lessonsSnapshot(pool(), actor, (await getSettings()).rules, day, open)
})
export const POST = (request: Request) => handle(request, async (actor, body) => {
  const r = registerSchema.parse(body), { rules } = await getSettings(), save = () => tx((db) => saveRegister(db, actor, rules, r))
  // Two copies of the same register arriving together: the second try finds the first already stored.
  return save().catch((e) => { if (isUniqueViolation(e)) return save(); throw e })
})
