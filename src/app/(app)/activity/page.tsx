import { Page, int, when, type Search } from '@/components/ui'
import { requireActor } from '@/lib/access'
import { pool, rows } from '@/lib/db'

export default async function Activity({ searchParams }: { searchParams: Search }) {
  await requireActor('manage')
  const before = int((await searchParams).before), list = await rows<{ id: number; at: Date; actor_email: string | null; action: string; detail: string | null; student_id: number | null; student: string | null }>(pool(),
    'select a.id, a.at, a.actor_email, a.action, a.detail, a.student_id, s.name student from attendance.activity a left join public.students s on s.id = a.student_id where $1::bigint is null or a.id < $1 order by a.id desc limit 100', [before ?? null])
  return (
    <Page title="Activity" lead="Every sign-in, correction, change and download. Nobody can edit or empty this list from here. It’s the same log the learner records system uses.">
      <table className="ruled log"><thead><tr><th>When</th><th>Who</th><th>What</th><th>Learner</th><th>Detail</th></tr></thead><tbody>{list.map((a) => <tr key={a.id}><td>{when(a.at)}</td><td>{a.actor_email}</td><td>{a.action.replace('attendance.', '')}</td><td>{a.student_id && <a href={`/learners/${a.student_id}`}>{a.student}</a>}</td><td>{a.detail}</td></tr>)}</tbody></table>
      {list.length === 100 && <p className="pager"><a href={`?before=${list.at(-1)!.id}`}>Older</a></p>}
    </Page>
  )
}
