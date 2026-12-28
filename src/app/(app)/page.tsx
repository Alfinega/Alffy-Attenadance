import { redirect } from 'next/navigation'
import { Figures, Page, Said, type Search } from '@/components/ui'
import { can, className, requireActor } from '@/lib/access'
import { one, pool, rows } from '@/lib/db'
import { daysOf, flagsFor, type Status } from '@/lib/services/days'
import { getSettings } from '@/lib/settings'
import { clockOf, showDay } from '@/lib/time'
import { dayFrom, lastGateMark, reachesOf } from '@/lib/view'

export default async function Today({ searchParams }: { searchParams: Search }) {
  const actor = await requireActor(), { rules } = await getSettings(), { heads, teaches } = await reachesOf(actor), day = dayFrom((await searchParams).day)
  if (!heads.length && !teaches && !actor.hod.length && can(actor, 'gate')) redirect('/gate')
  const [open, days, flags, seen] = await Promise.all([
    one<{ term: number }>(pool(), 'select term from attendance.school_days($1, $1, $2::jsonb)', [day, JSON.stringify(rules)]),
    heads.length ? daysOf(pool(), rules, { from: day, to: day, ...(heads.length === 1 ? { classId: heads[0]!.id } : {}) }) : [], flagsFor(pool(), rules, { from: day, to: day }, actor), lastGateMark(),
  ])
  const terms = await rows(pool(), 'select 1 from attendance.term_dates limit 1'), ids = new Set(heads.map((h) => h.id)), mine = days.filter((d) => ids.has(d.class_id))
  const n = (s: Status, list = mine) => list.filter((d) => d.status === s).length, unanswered = flags.filter((f) => !f.outcome).length, out = mine.filter((d) => d.sign_out === 'missing')
  return (
    <Page title={showDay(day)} lead={open ? `Term ${open.term}${seen ? `. The last mark reached here at ${clockOf(seen)}.` : '. No gate or roll call marks have arrived today.'}` : 'Not a school day.'}
      actions={<form className="toolbar" method="get"><label className="field"><span>Day</span><input type="date" name="day" defaultValue={day} /></label><button className="quiet">Show</button></form>}>
      {!terms.length && <p className="warn">Term dates haven’t been entered, so no day counts yet. {can(actor, 'timetable') ? <a href="/setup">Enter them</a> : 'The digital manager enters them.'}</p>}
      {open && heads.length > 0 && <>
        <Figures items={[['Here', n('present') + n('late')], ['Late', n('late')], ['Absent', n('absent')], ['Excused', n('excused')], ['Not here yet', n('pending')], ['No record', n('unknown')]]} />
        <div className="scroll"><table className="ruled"><thead><tr><th>Class</th><th className="num">Learners</th><th className="num">Here</th><th className="num">Late</th><th className="num">Absent</th><th className="num">Excused</th><th className="num">Not here yet</th><th className="num">No record</th></tr></thead>
          <tbody>{heads.map((h) => { const c = mine.filter((d) => d.class_id === h.id); return c.length > 0 && <tr key={h.id}><td><a href={`/classes/${h.id}?day=${day}`}>{className(h)}</a></td><td className="num">{c.length}</td><td className="num">{n('present', c) + n('late', c)}</td><td className="num">{n('late', c)}</td><td className="num">{n('absent', c)}</td><td className="num">{n('excused', c)}</td><td className="num">{n('pending', c)}</td><td className="num">{n('unknown', c)}</td></tr> })}</tbody></table></div>
        {out.length > 0 && <section><h2>Didn’t sign out ({out.length})</h2><p>These day scholars came in and have no leaving time. Check that they got home before correcting anything.</p>
          <ul>{out.slice(0, 40).map((d) => <li key={d.student_id}><a href={`/learners/${d.student_id}?day=${day}`}>{d.name}</a>, in at {clockOf(d.arrived_at) || 'a time not known'}</li>)}</ul>{out.length > 40 && <p>And {out.length - 40} more.</p>}</section>}
        {heads.length === 1 && <section><h2>Not here</h2><ul>{mine.filter((d) => d.status === 'absent').map((d) => <li key={d.student_id}><a href={`/learners/${d.student_id}?day=${day}`}>{d.name}</a> <Said status={d.status} /></li>)}</ul></section>}
      </>}
      {(teaches || flags.length > 0) && <section><h2>To follow up</h2>{unanswered ? <p><a href={`/flags?from=${day}&to=${day}`}>{unanswered} {unanswered === 1 ? 'difference' : 'differences'} between the gate and the lessons</a></p> : <p>The gate and the lesson registers agree so far.</p>}</section>}
      {teaches && <section><h2>Your lessons</h2><p><a className="button" href="/lessons">Open today’s lessons</a></p></section>}
      {actor.hod.length > 0 && <section><h2>Your department</h2><p><a href="/reports/lessons">Registers and attendance in your subject</a></p></section>}
      {!heads.length && !teaches && !actor.hod.length && <p className="empty">You have no classes yet. The digital manager gives you classes in the learner records system.</p>}
    </Page>
  )
}
