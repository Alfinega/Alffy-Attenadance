import { notFound } from 'next/navigation'
import { correct, excuse, unexcuse } from '@/app/actions'
import { ActionForm } from '@/components/form'
import { Field, Figures, Page, Said, Select, int, percent, when, type Search } from '@/components/ui'
import { can, className, learnerFor, requireActor } from '@/lib/access'
import { pool } from '@/lib/db'
import { EXCUSES } from '@/lib/schemas'
import { daysOf, excusesOf, historyOf, mayCorrect, STATUS } from '@/lib/services/days'
import { learnerLines } from '@/lib/services/reports'
import { getSettings } from '@/lib/settings'
import { clockOf, dayOf, showDay } from '@/lib/time'
import { dayFrom, rangeFrom } from '@/lib/view'

export default async function Learner({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Search }) {
  const actor = await requireActor(), id = int((await params).id), q = await searchParams, day = dayFrom(q.day), { rules } = await getSettings()
  const s = id && (await learnerFor(pool(), actor, id, Number(day.slice(0, 4))))
  if (!s) notFound()
  const { from, to } = await rangeFrom({}), whole = { from, to, studentId: s.id }
  const [days, line, history, excuses, may, chosen] = await Promise.all([daysOf(pool(), rules, whole), learnerLines(pool(), rules, whole), historyOf(pool(), s.id, day), excusesOf(pool(), s.id), mayCorrect(pool(), actor, rules, s.id, day), daysOf(pool(), rules, { from: day, to: day, studentId: s.id })])
  const d = chosen[0], l = line[0], today = dayOf(), mayExcuse = can(actor, 'excuseAll') || !can(actor, 'seeAll')
  return (
    <Page title={s.name} back={[`/classes/${s.class_id}?day=${day}`, className(s)]} lead={`${className(s)}${s.admission_no ? `, ${s.admission_no}` : ''}${s.residence ? `, ${s.residence}` : ''}${s.status !== 'active' ? `. Status: ${s.status}` : ''}`}>
      {l && <Figures items={[['Attendance this term', percent(l.rate)], ['Late', l.late], ['Absent', l.absent], ['Excused', l.excused], ['Left early', l.early], ['Lessons missed while here', l.missed]]} />}
      <section id="day"><h2>{showDay(day)}</h2>
        {d ? <p><Said status={d.status} />{d.arrived_at && `, arrived ${clockOf(d.arrived_at)}`}{d.by_roll_call && ' at roll call'}{d.left_at && `, left ${clockOf(d.left_at)}`}{d.left_early && ` early: ${d.left_reason ?? 'no reason given'}`}{d.sign_out === 'missing' && '. Didn’t sign out'}{d.corrected && '. This day was corrected'}</p> : <p>Not a school day for this learner.</p>}
        {(history.marks.length > 0 || history.corrections.length > 0) && <table className="ruled log"><thead><tr><th>Recorded</th><th>What</th><th>By</th><th>Note</th></tr></thead><tbody>
          {history.marks.map((m) => <tr key={m.id}><td>{clockOf(m.at)}{m.received_at.getTime() - m.at.getTime() > 10 * 60_000 && <span className="none"> sent {when(m.received_at)}</span>}</td><td>{m.direction === 'in' ? 'Arrived' : 'Left'}, {{ card: 'card', search: 'found by name', roll_call: 'roll call' }[m.source]}{m.undone && <b> undone</b>}</td><td>{m.by}</td><td>{m.reason}{m.approved_by && `, allowed by ${m.approved_by}`}</td></tr>)}
          {history.corrections.map((c, i) => <tr key={i}><td>{when(c.made_at)}</td><td>Corrected to {STATUS[c.status].toLowerCase()}{c.arrived_at && `, in ${clockOf(c.arrived_at)}`}{c.left_at && `, out ${clockOf(c.left_at)}`}{c.left_unknown && ', leaving time not known'}</td><td>{c.by}</td><td>{c.reason}</td></tr>)}</tbody></table>}
        {history.lessons.length > 0 && <p>Lessons: {history.lessons.map((x) => `${x.period} ${x.subject} ${x.status === 'absent' ? 'away' : x.status === 'late' ? 'late' : 'here'}`).join('. ')}.</p>}
        {d && may && <details><summary>Correct this day</summary><ActionForm action={correct} submit="Save correction">
          <input type="hidden" name="student_id" value={s.id} /><input type="hidden" name="day" value={day} />
          <p>A correction replaces the whole day. The marks above stay in the history.</p>
          <div className="fields"><Select label="The day was" name="status" value={d.status === 'late' ? 'late' : d.status === 'absent' ? 'absent' : 'present'} options={[['present', 'Present'], ['late', 'Late'], ['absent', 'Absent']]} />
            <Field label="Arrived" name="arrived" type="time" value={clockOf(d.arrived_at)} hint="Leave empty if not known" /><Field label="Left" name="left" type="time" value={clockOf(d.left_at)} />
            <label className="check"><input type="checkbox" name="left_unknown" defaultChecked={d.sign_out === 'not_known'} /> They went home, time not known</label></div>
          <Field label="Why are you correcting it?" name="reason" required max={300} /></ActionForm></details>}
        {d && !may && <p className="none">{can(actor, 'seeAll') ? 'The class teacher or the Director of Studies corrects days.' : `Days older than ${rules.correction_days} days are corrected by the Director of Studies.`}</p>}
      </section>
      <section><h2>Known reasons for being away</h2>
        {excuses.length > 0 ? <ul className="teaching">{excuses.map((e) => <li key={e.id}><span>{e.from_day === e.to_day ? showDay(e.from_day) : `${showDay(e.from_day)} to ${showDay(e.to_day)}`}: {EXCUSES[e.kind as keyof typeof EXCUSES]}{e.note && `, ${e.note}`}. {e.by}{e.withdrawn_at && <b> Withdrawn</b>}</span>{!e.withdrawn_at && mayExcuse && <ActionForm action={unexcuse.bind(null, e.id)} submit="Withdraw" quiet className="inline" />}</li>)}</ul> : <p>None recorded.</p>}
        {mayExcuse && <details><summary>Add a reason</summary><ActionForm action={excuse} submit="Save reason" reset><input type="hidden" name="student_id" value={s.id} />
          <div className="fields"><Field label="First day" name="from_day" type="date" value={day} required /><Field label="Last day" name="to_day" type="date" value={day} required /><Select label="Reason" name="kind" options={Object.entries(EXCUSES)} /><Field label="Note" name="note" max={200} hint="Leave out medical details" /></div></ActionForm></details>}
      </section>
      <section><h2>This term</h2><div className="scroll"><table className="ruled"><thead><tr><th>Day</th><th>Was</th><th>Arrived</th><th>Left</th></tr></thead><tbody>
        {days.map((x) => <tr key={x.day}><td><a href={`?day=${x.day}#day`}>{x.day === today ? 'Today' : showDay(x.day)}</a></td><td><Said status={x.status} />{x.corrected && <span className="tag">Corrected</span>}</td><td>{clockOf(x.arrived_at)}</td><td>{clockOf(x.left_at)}{x.left_early && ' early'}{x.sign_out === 'missing' && 'Not signed out'}</td></tr>)}</tbody></table></div></section>
    </Page>
  )
}
