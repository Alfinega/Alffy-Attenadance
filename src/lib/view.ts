import { pool, one, rows } from './db'
import { can, headClasses } from './access'
import type { Actor } from './auth'
import type { Term } from './services/setup'
import { addDays, dayOf, isDay } from './time'

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? ''
/** The day in the address, never later than today. */
export const dayFrom = (v: string | string[] | undefined) => { const d = first(v), t = dayOf(); return isDay(d) && d <= t ? d : t }
/** The stretch a report covers: the dates in the address, or the current term so far. */
export async function rangeFrom(q: Record<string, string | string[] | undefined>) {
  const today = dayOf(), term = await one<Term>(pool(), 'select * from attendance.term_dates where starts_on <= $1 order by starts_on desc limit 1', [today])
  const to0 = first(q.to), from0 = first(q.from)
  const to = isDay(to0) && to0 <= today ? to0 : term && term.ends_on < today ? term.ends_on : today, start = isDay(from0) ? from0 : term?.starts_on ?? addDays(today, -30)
  // At most one school year at a time, so no address can ask for everything at once.
  const from = start > to ? to : start < addDays(to, -366) ? addDays(to, -366) : start
  return { from, to, term: term && from === term.starts_on ? term : undefined }
}
export async function reachesOf(actor: Actor) {
  const year = Number(dayOf().slice(0, 4)), heads = await headClasses(pool(), actor, year)
  const teaches = !!(await one(pool(), 'select 1 from public.teaching where user_id = $1 and academic_year = $2 limit 1', [actor.id, year]))
  return { year, heads, teaches, whole: can(actor, 'schoolReport') }
}
export const lastGateMark = async () => (await rows<{ at: Date | null }>(pool(), 'select max(received_at) as at from attendance.movement where day = $1', [dayOf()]))[0]?.at ?? null
