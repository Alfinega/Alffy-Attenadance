import { answer, markPresent } from '@/app/actions'
import { ActionForm } from '@/components/form'
import { Page, Select, first, type Search } from '@/components/ui'
import { can, className, requireActor } from '@/lib/access'
import { pool } from '@/lib/db'
import { OUTCOMES } from '@/lib/schemas'
import { flagsFor } from '@/lib/services/days'
import { getSettings } from '@/lib/settings'
import { addDays, clockOf, dayOf, isDay, showDay } from '@/lib/time'
import { lastGateMark, reachesOf } from '@/lib/view'

export default async function Flags({ searchParams }: { searchParams: Search }) {
  const actor = await requireActor(), q = await searchParams, today = dayOf(), { rules } = await getSettings(), { heads, whole } = await reachesOf(actor)
  const to = isDay(first(q.to)) && first(q.to) <= today ? first(q.to) : today, wanted = isDay(first(q.from)) ? first(q.from) : addDays(to, -6), from = wanted > to ? to : wanted < addDays(to, -31) ? addDays(to, -31) : wanted
  const flags = await flagsFor(pool(), rules, { from, to }, actor), seen = await lastGateMark(), open = flags.filter((f) => !f.outcome), done = flags.filter((f) => f.outcome)
  const answers = can(actor, 'correctAll') || actor.principal || !can(actor, 'seeAll'), linked = new Set(heads.map((h) => h.id))
  const name = (f: (typeof flags)[number]) => (linked.has(f.class_id) ? <a href={`/learners/${f.student_id}?day=${f.day}`}>{f.name}</a> : f.name)
  return (
    <Page title="Follow up" lead="Where the gate and the lesson registers tell different stories."
      actions={<form className="toolbar" method="get"><label className="field"><span>From</span><input type="date" name="from" defaultValue={from} /></label><label className="field"><span>To</span><input type="date" name="to" defaultValue={to} /></label><button className="quiet">Show</button></form>}>
      {to === today && <p className="none">{seen ? `The last gate or roll call mark arrived at ${clockOf(seen)}. A device that’s been without a network may still hold some, so check before you act on today’s list.` : 'No gate marks have arrived today.'}</p>}
      {open.length === 0 && <p className="empty">Nothing is waiting for an answer from {showDay(from)} to {showDay(to)}.</p>}
      {open.slice(0, 200).map((f) => (
        <div className="flag" key={`${f.kind}${f.student_id}${f.day}${f.period_id}`}>
          <p><b>{name(f)}</b>, {className(f)}. {showDay(f.day)}, {f.period}, {f.subject}<br />{f.kind === 'missed_lesson' ? `At school, but marked away by ${f.teacher}.` : `Marked here by ${f.teacher}, but no arrival was recorded.`}</p>
          {answers && f.kind === 'not_at_gate' && (whole ? can(actor, 'correctAll') : linked.has(f.class_id)) && <ActionForm action={markPresent.bind(null, f.student_id, f.day)} submit="Count as present" className="inline" />}
          {answers && <ActionForm action={answer} submit="Save answer" quiet className="answer"><input type="hidden" name="kind" value={f.kind} /><input type="hidden" name="student_id" value={f.student_id} /><input type="hidden" name="day" value={f.day} /><input type="hidden" name="period_id" value={f.period_id} />
            <Select label="Answer" name="outcome" options={Object.entries(OUTCOMES)} /><label className="field"><span>What you found out</span><input name="note" maxLength={200} /></label></ActionForm>}
        </div>))}
      {open.length > 200 && <p>{open.length - 200} more. Choose fewer days to see them.</p>}
      {done.length > 0 && <section><h2>Answered</h2><ul className="teaching">{done.slice(0, 100).map((f) => <li className="answered" key={`${f.kind}${f.student_id}${f.day}${f.period_id}`}><span>{showDay(f.day)}, {name(f)}, {f.period} {f.subject}: {OUTCOMES[f.outcome as keyof typeof OUTCOMES]}{f.note && `, ${f.note}`}. {f.answered_by}</span></li>)}</ul></section>}
    </Page>
  )
}
