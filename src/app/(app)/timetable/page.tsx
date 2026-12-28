import { endPeriod, savePeriod } from '@/app/actions'
import { ActionForm } from '@/components/form'
import { Field, Page } from '@/components/ui'
import { className, headClasses, requireActor } from '@/lib/access'
import { pool, rows } from '@/lib/db'
import { listPeriods } from '@/lib/services/setup'
import { dayOf } from '@/lib/time'

export default async function Timetable() {
  const actor = await requireActor('timetable'), today = dayOf(), [classes, periods, filled] = await Promise.all([headClasses(pool(), actor, Number(today.slice(0, 4))), listPeriods(pool()),
    rows<{ class_id: number; n: number }>(pool(), 'select class_id, count(*) n from attendance.timetable where $1::date between from_day and to_day group by 1', [today])])
  const n = new Map(filled.map((f) => [f.class_id, f.n]))
  return (
    <Page title="Timetable" lead="Bell times first, then each class’s week. Who teaches what comes from the learner records system.">
      <section><h2>Bell times</h2>{periods.length > 0 && <ul className="teaching">{periods.map((p) => <li key={p.id}><ActionForm action={savePeriod.bind(null, p.id)} submit="Save" quiet className="inline"><input name="name" defaultValue={p.name} aria-label="Name" style={{ width: '9rem' }} /><input name="starts_at" type="time" defaultValue={p.starts_at} aria-label="Starts" style={{ width: '8rem' }} /><input name="ends_at" type="time" defaultValue={p.ends_at} aria-label="Ends" style={{ width: '8rem' }} /></ActionForm><ActionForm action={endPeriod.bind(null, p.id)} submit="Remove" quiet className="inline" confirm={`Remove ${p.name}? Old registers keep it.`} /></li>)}</ul>}
        <details open={!periods.length}><summary>Add a period</summary><ActionForm action={savePeriod.bind(null, null)} submit="Add period" reset><div className="fields"><Field label="Name" name="name" required max={40} hint="Such as Period 1" /><Field label="Starts" name="starts_at" type="time" required /><Field label="Ends" name="ends_at" type="time" required /></div></ActionForm></details></section>
      <section><h2>Classes</h2>{!periods.length ? <p className="empty">Add the bell times first.</p> : <table className="ruled"><thead><tr><th>Class</th><th className="num">Lessons a week</th></tr></thead><tbody>{classes.map((c) => <tr key={c.id}><td><a href={`/timetable/${c.id}`}>{className(c)}</a></td><td className="num">{n.get(c.id) ?? 0}</td></tr>)}</tbody></table>}</section>
    </Page>
  )
}
