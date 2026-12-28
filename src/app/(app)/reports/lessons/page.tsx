import { notFound } from 'next/navigation'
import { PrintButton } from '@/components/form'
import { Page, percent, type Search } from '@/components/ui'
import { can, className, requireActor } from '@/lib/access'
import { pool } from '@/lib/db'
import { lessonLines, missingSubject } from '@/lib/services/reports'
import { listSubjectIds } from '@/lib/services/subjects'
import { getSettings } from '@/lib/settings'
import { showDay } from '@/lib/time'
import { rangeFrom } from '@/lib/view'

export default async function LessonReports({ searchParams }: { searchParams: Search }) {
  const actor = await requireActor(), whole = can(actor, 'schoolReport'), { rules } = await getSettings(), range = await rangeFrom(await searchParams)
  if (!whole && !actor.hod.length) notFound()
  const subjects = whole ? await listSubjectIds(pool()) : actor.hod, scope = { from: range.from, to: range.to, subjects }
  const [lines, often] = await Promise.all([lessonLines(pool(), rules, scope), missingSubject(pool(), rules, scope)])
  return (
    <Page title="Lesson reports" lead={`${showDay(range.from)} to ${showDay(range.to)}. A missing register says only that none was saved, not why. Ask before drawing a conclusion about a colleague.`} actions={<><a className="button" href={`/reports/file?kind=lessons&from=${range.from}&to=${range.to}`}>Excel</a><PrintButton>Print</PrintButton></>}>
      <form className="toolbar screen" method="get"><label className="field"><span>From</span><input type="date" name="from" defaultValue={range.from} /></label><label className="field"><span>To</span><input type="date" name="to" defaultValue={range.to} /></label><button className="quiet">Show</button></form>
      {!lines.length ? <p className="empty">No lessons are timetabled in these dates.</p> : <div className="scroll"><table className="ruled"><thead><tr><th>Subject</th><th>Class</th><th>Teacher</th><th className="num">Lessons</th><th className="num">Registers</th><th className="num">Not taught</th><th className="num">No register</th><th className="num">Attendance</th></tr></thead>
        <tbody>{lines.map((l) => <tr key={`${l.class_id}/${l.subject_id}`}><td>{l.subject}</td><td>{className(l)}</td><td>{l.teacher}</td><td className="num">{l.expected}</td><td className="num">{l.taken}</td><td className="num">{l.not_taught}</td><td className="num">{l.missing}</td><td className="num">{percent(l.rate)}</td></tr>)}</tbody></table></div>}
      <section><h2>Often missing a subject</h2><p>Away from at least 3 lessons and a fifth of those marked, whether or not they were at school.</p>
        {often.length ? <div className="scroll"><table className="ruled"><thead><tr><th>Learner</th><th>Class</th><th>Subject</th><th className="num">Missed</th><th className="num">Of</th></tr></thead><tbody>{often.map((m) => <tr key={`${m.student_id}${m.subject}`}><td>{m.name}</td><td>{className(m)}</td><td>{m.subject}</td><td className="num">{m.absent}</td><td className="num">{m.marked}</td></tr>)}</tbody></table></div> : <p className="empty">Nobody.</p>}</section>
    </Page>
  )
}
