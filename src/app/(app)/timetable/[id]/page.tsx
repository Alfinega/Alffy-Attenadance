import { notFound } from 'next/navigation'
import { saveChoice, saveTimetable } from '@/app/actions'
import { ActionForm } from '@/components/form'
import { Field, Page, int } from '@/components/ui'
import { className, requireActor } from '@/lib/access'
import { one, pool, rows } from '@/lib/db'
import { classLists } from '@/lib/services/lessons'
import { classTeaching, classTimetable, listPeriods } from '@/lib/services/setup'
import { getSettings } from '@/lib/settings'
import { dayOf, WEEKDAYS } from '@/lib/time'

export default async function ClassWeek({ params }: { params: Promise<{ id: string }> }) {
  await requireActor('timetable')
  const id = int((await params).id), today = dayOf(), year = Number(today.slice(0, 4)), { rules } = await getSettings()
  const c = id && (await one<{ id: number; level: string; stream: string }>(pool(), 'select id, level, stream from public.classes where id = $1', [id]))
  if (!c) notFound()
  const [slots, teaching, periods, people, takes] = await Promise.all([classTimetable(pool(), c.id), classTeaching(pool(), c.id, year), listPeriods(pool()), classLists(pool(), [c.id], year),
    rows<{ enrolment_id: number; subject_id: number }>(pool(), 'select t.* from attendance.subject_choice t join public.enrolments e on e.id = t.enrolment_id where e.class_id = $1 and e.academic_year = $2', [c.id, year])])
  const at = (d: number, p: number) => slots.filter((s) => s.weekday === d && s.period_id === p), depth = Math.max(1, ...periods.flatMap((p) => rules.week.map((d) => at(d, p.id).length))) + 1
  const subjects = [...new Map(teaching.map((t) => [t.subject_id, t.subject]))]
  return (
    <Page title={`${className(c)} timetable`} back={['/timetable', 'timetable']} lead="Two subjects in one box are lessons at the same time, for classes that split.">
      {!teaching.length ? <p className="empty">Nobody is set to teach this class yet. Give teachers their classes and subjects under Staff in the learner records system, and they appear here.</p> : <>
        <ActionForm action={saveTimetable.bind(null, c.id)} submit="Save timetable"><div className="scroll"><table className="ruled week"><thead><tr><th></th>{rules.week.map((d) => <th key={d}>{WEEKDAYS[d - 1]}</th>)}</tr></thead><tbody>
          {periods.map((p) => <tr key={p.id}><th>{p.name}<br />{p.starts_at}</th>{rules.week.map((d) => { const has = at(d, p.id); return <td key={d}>{Array.from({ length: depth }, (_, i) => (i <= has.length && (i < 2 || i <= has.length)) && <select key={i} name={`cell/${d}/${p.id}/${i}`} defaultValue={has[i] ? `${has[i].subject_id}/${has[i].user_id}` : ''} aria-label={`${WEEKDAYS[d - 1]} ${p.name}${i ? ', at the same time' : ''}`} hidden={i > 0 && !has[i] && !has[i - 1]}><option value="">{i ? 'and' : ''}</option>{teaching.map((t) => <option key={`${t.subject_id}/${t.user_id}`} value={`${t.subject_id}/${t.user_id}`}>{t.subject}, {t.teacher}</option>)}</select>)}</td> })}</tr>)}</tbody></table></div>
          <Field label="Starts from" name="from" type="date" value={today} hint="Lessons before this day keep the old timetable" /></ActionForm>
        <section><h2>Subjects not everyone takes</h2><p>Untick the learners who don’t take a subject, so they aren’t marked away from it.</p>
          {subjects.map(([sid, name]) => { const only = new Set(takes.filter((t) => t.subject_id === sid).map((t) => t.enrolment_id)); return <details key={sid}><summary>{name}: {only.size ? `${only.size} of ${people.length}` : 'everyone'}</summary><ActionForm action={saveChoice.bind(null, c.id, sid, year)} submit="Save list"><ul className="tick-list">{people.map((s) => <li key={s.id}><label className="check"><input type="checkbox" name="takes" value={s.enrolment_id} defaultChecked={!only.size || only.has(s.enrolment_id)} /> {s.name}</label></li>)}</ul></ActionForm></details> })}</section></>}
    </Page>
  )
}
