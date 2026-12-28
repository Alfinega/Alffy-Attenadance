import { notFound } from 'next/navigation'
import { PrintButton } from '@/components/form'
import { Page, int, type Search } from '@/components/ui'
import { classReach, className, requireActor } from '@/lib/access'
import { one, pool } from '@/lib/db'
import { classLists } from '@/lib/services/lessons'
import { listPeriods } from '@/lib/services/setup'
import { getSettings } from '@/lib/settings'
import { dayOf } from '@/lib/time'

/** For a day with no power: a sheet that lists the class with a box for each mark. */
export default async function Paper({ searchParams }: { searchParams: Search }) {
  const actor = await requireActor(), id = int((await searchParams).class), year = Number(dayOf().slice(0, 4)), { school } = await getSettings()
  const c = id && (await one<{ id: number; level: string; stream: string }>(pool(), 'select id, level, stream from public.classes where id = $1', [id]))
  if (!c || !(await classReach(pool(), actor, c.id, year)).view) notFound()
  const [people, periods] = await Promise.all([classLists(pool(), [c.id], year), listPeriods(pool())])
  return (
    <Page title="Paper sheet" actions={<PrintButton>Print</PrintButton>}>
      <p className="screen">Keep a few printed for power cuts. Afterwards, enter the arrivals as a whole-class roll call and the lessons as registers. The time you type a correction and the time on the paper are both kept.</p>
      <table className="paper"><thead><tr><th colSpan={4 + periods.length}>{school.name}. {className(c)}. Date: ____ / ____ / ________ Filled in by: ______________________</th></tr>
        <tr><th>No.</th><th>Learner</th><th>In</th><th>Out</th>{periods.map((p) => <th key={p.id}>{p.name.replace(/^Period /, 'P')}</th>)}</tr></thead>
        <tbody>{people.map((p, i) => <tr key={p.id}><td>{i + 1}</td><td>{p.name}{p.boarder && ' (B)'}</td><td className="blank" /><td className="blank" />{periods.map((x) => <td key={x.id} />)}</tr>)}</tbody></table>
    </Page>
  )
}
