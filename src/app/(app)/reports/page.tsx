import { notFound } from 'next/navigation'
import { PrintButton } from '@/components/form'
import { Figures, Page, int, percent, type Search } from '@/components/ui'
import { className, requireActor } from '@/lib/access'
import { pool } from '@/lib/db'
import { atRisk, learnerLines, lessonLines, totals, type Total } from '@/lib/services/reports'
import { getSettings } from '@/lib/settings'
import { showDay } from '@/lib/time'
import { rangeFrom, reachesOf } from '@/lib/view'

const Table = ({ head, list }: { head: string; list: Total[] }) => <div className="scroll"><table className="ruled"><thead><tr><th>{head}</th><th className="num">Learners</th><th className="num">Attendance</th><th className="num">Days late</th><th className="num">Days absent</th><th className="num">Days excused</th></tr></thead>
  <tbody>{list.map((t) => <tr key={t.label}><td>{t.label}</td><td className="num">{t.learners}</td><td className="num">{percent(t.rate)}</td><td className="num">{t.late}</td><td className="num">{t.absent}</td><td className="num">{t.excused}</td></tr>)}</tbody></table></div>

export default async function Reports({ searchParams }: { searchParams: Search }) {
  const actor = await requireActor(), q = await searchParams, { rules } = await getSettings(), { heads, whole } = await reachesOf(actor), range = await rangeFrom(q)
  if (!heads.length) notFound()
  const chosen = int(q.class), c = heads.find((h) => h.id === chosen) ?? (whole ? undefined : heads[0]), scope = { from: range.from, to: range.to, classId: c?.id }
  const [lines, lessons] = await Promise.all([learnerLines(pool(), rules, scope), lessonLines(pool(), rules, scope)])
  const all = totals(lines, () => 'All')[0], risk = atRisk(lines, rules), expected = lessons.reduce((n, l) => n + l.expected, 0), done = lessons.reduce((n, l) => n + l.taken + l.not_taught, 0), missed = lines.reduce((n, l) => n + l.missed, 0)
  const unknown = lines.reduce((n, l) => n + l.unknown, 0), query = `from=${range.from}&to=${range.to}${c ? `&class=${c.id}` : ''}`
  return (
    <Page title={c ? `${className(c)} attendance` : 'School attendance'} lead={`${range.term ? `Term ${range.term.term}, ` : ''}${showDay(range.from)} to ${showDay(range.to)}. ${c ? '' : 'This first part holds counts only, so it can go to the Board.'}`}
      actions={<><a className="button" href={`/reports/file?${query}`}>Excel</a><PrintButton>Print</PrintButton></>}>
      <form className="toolbar screen" method="get">{heads.length > 1 && <label className="field"><span>Class</span><select name="class" defaultValue={c?.id ?? ''}>{whole && <option value="">Whole school</option>}{heads.map((h) => <option key={h.id} value={h.id}>{className(h)}</option>)}</select></label>}
        <label className="field"><span>From</span><input type="date" name="from" defaultValue={range.from} /></label><label className="field"><span>To</span><input type="date" name="to" defaultValue={range.to} /></label><button className="quiet">Show</button></form>
      <Figures items={[['Attendance', percent(all?.rate ?? null)], ['Learners', all?.learners ?? 0], ['Need follow up', risk.length], ['Registers taken', percent(expected ? Math.round((1000 * done) / expected) / 10 : null)], ['Lessons missed while here', missed]]} />
      {unknown > 0 && <p className="none">{unknown} learner days have no record and are left out, because nobody used the gate or called the roll.</p>}
      {!c && <><section><h2>By class</h2><Table head="Class" list={totals(lines, className)} /></section><section><h2>Girls and boys</h2><Table head="" list={totals(lines, (l) => (l.sex === 'F' ? 'Girls' : 'Boys'))} /></section></>}
      <section><h2>Learners to follow up</h2><p>Absent {rules.warn_days} school days in a row or more, or here less than {rules.warn_rate}% of at least 5 days.</p>
        {risk.length ? <div className="scroll"><table className="ruled"><thead><tr><th>Learner</th><th>Class</th><th className="num">Attendance</th><th className="num">Absent in a row</th><th className="num">Days absent</th></tr></thead><tbody>{risk.slice(0, 100).map((l) => <tr key={l.student_id}><td><a href={`/learners/${l.student_id}`}>{l.name}</a></td><td>{className(l)}</td><td className="num">{percent(l.rate)}</td><td className="num">{l.run}</td><td className="num">{l.absent}</td></tr>)}</tbody></table></div> : <p className="empty">Nobody.</p>}</section>
      {c && <section><h2>Everyone</h2><div className="scroll"><table className="ruled"><thead><tr><th>Learner</th><th className="num">Attendance</th><th className="num">Present</th><th className="num">Late</th><th className="num">Absent</th><th className="num">Excused</th><th className="num">Left early</th><th className="num">Not signed out</th><th className="num">Lessons missed</th></tr></thead>
        <tbody>{lines.map((l) => <tr key={l.student_id}><td><a href={`/learners/${l.student_id}`}>{l.name}</a></td><td className="num">{percent(l.rate)}</td><td className="num">{l.present}</td><td className="num">{l.late}</td><td className="num">{l.absent}</td><td className="num">{l.excused}</td><td className="num">{l.early}</td><td className="num">{l.no_sign_out}</td><td className="num">{l.missed}</td></tr>)}</tbody></table></div></section>}
    </Page>
  )
}
