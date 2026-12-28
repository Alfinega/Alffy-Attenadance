import { notFound } from 'next/navigation'
import { closeDay, endDuty, giveDuty, openDay, saveDecision, saveTerm } from '@/app/actions'
import { ActionForm } from '@/components/form'
import { Field, Page, Select, when } from '@/components/ui'
import { can, requireActor } from '@/lib/access'
import { one, pool } from '@/lib/db'
import { listClosed, listDuties, listStaff, listTerms } from '@/lib/services/setup'
import { listSubjects } from '@/lib/services/subjects'
import { DECISIONS, getSettings, type Rules } from '@/lib/settings'
import { dayOf, showDay, WEEKDAYS } from '@/lib/time'

type D = (typeof DECISIONS)[number]
const show = (d: D, v: Rules[keyof Rules]) => d.kind.type === 'week' ? (v as number[]).map((n) => WEEKDAYS[n - 1]).join(', ') : d.kind.type === 'yesno' ? (v ? 'Yes' : 'No') : d.kind.type === 'choice' ? d.kind.options.find(([o]) => o === v)?.[1] ?? '' : String(v)
function Answer({ d, value }: { d: D; value: Rules[keyof Rules] }) {
  const k = d.kind
  if (k.type === 'week') return <fieldset className="week-days"><legend className="none">Days</legend>{WEEKDAYS.map((w, i) => <label className="check" key={w}><input type="checkbox" name="value" value={i + 1} defaultChecked={(value as number[]).includes(i + 1)} /> {w}</label>)}</fieldset>
  if (k.type === 'yesno') return <Select label="Answer" name="value" value={value ? 'yes' : 'no'} options={[['yes', 'Yes'], ['no', 'No']]} />
  if (k.type === 'choice') return <Select label="Answer" name="value" value={String(value)} options={k.options} />
  return <Field label="Answer" name="value" type={k.type === 'time' ? 'time' : 'number'} value={String(value)} required />
}
export default async function Setup() {
  const actor = await requireActor(), decide = can(actor, 'decide'), manage = can(actor, 'manage'), dates = can(actor, 'timetable')
  if (!decide && !dates) notFound()
  const { rules, decided } = await getSettings(), year = Number(dayOf().slice(0, 4)), left = DECISIONS.filter((d) => !decided[d.key]).length
  const [terms, closed, duties, staff, subjects, odd] = await Promise.all([listTerms(pool()), listClosed(pool(), year), listDuties(pool()), manage ? listStaff(pool()) : [], listSubjects(pool()),
    one<{ n: number }>(pool(), `select count(*) n from public.students where status = 'active' and (residence is null or residence !~* '^(day|board)')`)])
  return (
    <Page title="School decisions" lead={left ? `${left} of ${DECISIONS.length} are still open. Until the school decides, the system uses the answer shown.` : 'The school has decided every one.'}>
      {odd!.n > 0 && <p className="warn">{odd!.n} learners aren’t recorded as day or boarding in the learner records system. They count as day scholars until that’s filled in.</p>}
      <section><h2>Term dates</h2><p>No day counts until its term is entered here.</p>{terms.length > 0 && <ul>{terms.map((t) => <li key={`${t.academic_year}${t.term}`}>Term {t.term} {t.academic_year}: {showDay(t.starts_on)} to {showDay(t.ends_on)}</li>)}</ul>}
        {dates && <details open={!terms.length}><summary>Add or change a term</summary><ActionForm action={saveTerm} submit="Save term"><div className="fields"><Field label="Year" name="academic_year" value={year} inputMode="numeric" required /><Select label="Term" name="term" options={[[1, 'Term 1'], [2, 'Term 2'], [3, 'Term 3']]} /><Field label="First day" name="starts_on" type="date" required /><Field label="Last day" name="ends_on" type="date" required /></div></ActionForm></details>}</section>
      <section><h2>Days with no school in {year}</h2>{closed.length > 0 && <ul className="teaching">{closed.map((c) => <li key={c.day + c.level}>{showDay(c.day)}, {c.level || 'whole school'}: {c.reason}{dates && <ActionForm action={openDay.bind(null, c.day, c.level)} submit="Remove" quiet className="inline" />}</li>)}</ul>}
        {dates && <details><summary>Add a day</summary><ActionForm action={closeDay} submit="Add day" reset><div className="fields"><Field label="Day" name="day" type="date" required /><Select label="Who" name="level" blank="Whole school" options={['S1', 'S2', 'S3', 'S4', 'S5', 'S6'].map((l) => [l, `Only ${l}`])} /><Field label="Why" name="reason" required max={80} /></div></ActionForm></details>}</section>
      {DECISIONS.map((d) => <section className="decision" key={d.key}><h2>{d.ask}</h2><p>{d.why}</p>
        <p>{decided[d.key] ? <><span className="settled">Decided</span> by {decided[d.key]!.by}, {when(decided[d.key]!.at)}: </> : <><span className="open">Not decided.</span> Used until then: </>}<b>{show(d, rules[d.key])}</b></p>
        {decide && <details><summary>{decided[d.key] ? 'Change it' : 'Record the decision'}</summary><ActionForm action={saveDecision.bind(null, d.key)} submit="Save"><Answer d={d} value={rules[d.key]} /><Field label="Who decided" name="by" required max={80} /></ActionForm></details>}</section>)}
      {manage && <section><h2>Who does what</h2><p>Accounts are made in the learner records system. Here you add three duties it doesn’t have.</p>
        <ul className="teaching">{duties.map((d) => <li key={d.id}>{d.name}: {d.kind === 'gate' ? 'gate' : d.kind === 'principal' ? 'Principal' : `head of ${d.subject}`} <ActionForm action={endDuty.bind(null, d.id)} submit="End" quiet className="inline" /></li>)}</ul>
        <ActionForm action={giveDuty} submit="Give duty"><div className="fields"><Select label="Person" name="user_id" options={staff.map((s) => [s.id, `${s.name}, ${s.email}`])} /><Select label="Duty" name="kind" options={[['gate', 'Gate'], ['principal', 'Principal'], ['hod', 'Head of department']]} /><Select label="Subject" name="subject_id" blank="Only for a head of department" options={subjects.map((s) => [s.id, s.name])} /></div></ActionForm></section>}
    </Page>
  )
}
