import { notFound } from 'next/navigation'
import { Page, Said, int, type Search } from '@/components/ui'
import { classReach, className, requireActor } from '@/lib/access'
import { one, pool, rows } from '@/lib/db'
import { daysOf } from '@/lib/services/days'
import { EXCUSES } from '@/lib/schemas'
import { getSettings } from '@/lib/settings'
import { clockOf, showDay } from '@/lib/time'
import { dayFrom } from '@/lib/view'

const SHORT: Record<string, string> = { present: '✓', late: 'L', absent: 'A' }
export default async function ClassDay({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Search }) {
  const actor = await requireActor(), id = int((await params).id), day = dayFrom((await searchParams).day), { rules } = await getSettings()
  const c = id && (await one<{ id: number; level: string; stream: string }>(pool(), 'select id, level, stream from public.classes where id = $1', [id]))
  if (!c || !(await classReach(pool(), actor, c.id, Number(day.slice(0, 4)))).head) notFound()
  const [days, marks, lessons] = await Promise.all([
    daysOf(pool(), rules, { from: day, to: day, classId: c.id }),
    rows<{ lesson_id: number; student_id: number; status: string }>(pool(), 'select l.id lesson_id, m.student_id, m.status from attendance.lesson l join attendance.register_mark m on m.register_id = l.register_id where l.day = $1 and l.class_id = $2', [day, c.id]),
    rows<{ id: number; period: string; subject: string; state: string }>(pool(), 'select l.id, p.name period, s.name subject, l.state from attendance.lesson l join attendance.period p on p.id = l.period_id join public.subjects s on s.id = l.subject_id where l.day = $1 and l.class_id = $2 order by l.starts_at, s.name', [day, c.id]),
  ])
  const mark = new Map(marks.map((m) => [`${m.lesson_id}/${m.student_id}`, m.status]))
  return (
    <Page title={className(c)} back={[`/?day=${day}`, 'today']} lead={`${showDay(day)}. Choose a learner to see how each mark was made, or to correct it.`}
      actions={<><form className="toolbar" method="get"><label className="field"><span>Day</span><input type="date" name="day" defaultValue={day} /></label><button className="quiet">Show</button></form><a className="button quiet" href={`/paper?class=${c.id}`}>Paper sheet</a><a className="button quiet" href={`/reports?class=${c.id}`}>Term report</a></>}>
      {days.length === 0 ? <p className="empty">Nothing is expected on this day: it isn’t a school day for this class, or the class has no learners yet.</p> : <div className="scroll"><table className="ruled">
        <thead><tr><th>Learner</th><th>Day</th><th>Arrived</th><th>Left</th>{lessons.map((l) => <th key={l.id} title={`${l.period}, ${l.subject}`}>{l.period.replace(/^Period /, 'P')}<br />{l.subject.slice(0, 4)}</th>)}</tr></thead>
        <tbody>{days.map((d) => <tr key={d.student_id}><td><a href={`/learners/${d.student_id}?day=${day}`}>{d.name}</a>{d.boarder && <span className="tag">Boarder</span>}</td>
          <td><Said status={d.status} />{d.status === 'excused' && d.excuse && <> {EXCUSES[d.excuse as keyof typeof EXCUSES]}</>}{d.corrected && <span className="tag">Corrected</span>}</td>
          <td>{clockOf(d.arrived_at)}{d.by_roll_call && <span className="none"> roll call</span>}</td>
          <td>{clockOf(d.left_at)}{d.left_early && <> <span className="s late">Early</span> {d.left_reason ?? 'no reason given'}</>}{d.sign_out === 'missing' && <span className="s absent">Not signed out</span>}{d.sign_out === 'not_known' && <span className="none">Time not known</span>}</td>
          {lessons.map((l) => { const s = l.state === 'not_taught' ? 'not_taught' : mark.get(`${l.id}/${d.student_id}`); return <td key={l.id} className={`s ${s ?? 'unknown'}`} title={s === 'not_taught' ? 'Not taught' : s ?? 'Not in this register'}>{s === 'not_taught' ? 'n/t' : SHORT[s ?? ''] ?? ''}</td> })}</tr>)}</tbody></table></div>}
      {lessons.length > 0 && <p className="key">✓ here, L late, A away, n/t not taught. An empty box means the learner wasn’t in that register.</p>}
    </Page>
  )
}
