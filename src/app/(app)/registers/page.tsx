import { setCover } from '@/app/actions'
import { ActionForm } from '@/components/form'
import { Page, type Search } from '@/components/ui'
import { can, className, requireActor } from '@/lib/access'
import { pool, rows } from '@/lib/db'
import { listStaff } from '@/lib/services/setup'
import { getSettings } from '@/lib/settings'
import { clockOf, showDay } from '@/lib/time'
import { dayFrom, reachesOf } from '@/lib/view'

type Line = { period_id: number; period: string; starts_at: Date; class_id: number; level: string; stream: string; subject_id: number; subject: string; user_id: string; teacher: string; cover_id: string | null; cover: string | null; state: string; taken_by: string | null; taken_at: Date | null; versions: number }
const STATES: Record<string, [string, string]> = { taken: ['present', 'Taken'], not_taught: ['excused', 'Not taught'], missing: ['absent', 'No register'], coming: ['pending', 'Not started'] }
export default async function Registers({ searchParams }: { searchParams: Search }) {
  const actor = await requireActor(), day = dayFrom((await searchParams).day), { rules } = await getSettings(), { heads } = await reachesOf(actor), all = can(actor, 'seeAll')
  const list = await rows<Line>(pool(), `select x.period_id, x.period, x.starts_at, x.class_id, c.level, c.stream, x.subject_id, s.name subject, x.user_id, u.name teacher, x.cover_id, v.name cover, x.state, t.name taken_by, g.at taken_at,
      (select count(*) from attendance.register r where r.lesson_id = x.lesson_id) versions
    from attendance.expected_lessons($1, $1, $2::jsonb) x join public.classes c on c.id = x.class_id join public.subjects s on s.id = x.subject_id join public."user" u on u.id = x.user_id left join public."user" v on v.id = x.cover_id
    left join attendance.lesson l on l.id = x.lesson_id left join attendance.register g on g.id = l.register_id left join public."user" t on t.id = g.taken_by
    where $3 or coalesce(x.cover_id, x.user_id) = $4 or x.class_id = any($5::int[]) or x.subject_id = any($6::int[]) order by x.starts_at, c.level, c.stream, s.name`, [day, JSON.stringify(rules), all, actor.id, heads.map((h) => h.id), actor.hod])
  const manage = can(actor, 'timetable'), staff = manage ? await listStaff(pool()) : [], missing = list.filter((l) => l.state === 'missing').length
  return (
    <Page title="Registers" lead={`${showDay(day)}. ${list.length ? `${list.filter((l) => l.state === 'taken').length} of ${list.filter((l) => l.state !== 'coming').length} taken so far${missing ? `, ${missing} missing` : ''}.` : ''}`}
      actions={<form className="toolbar" method="get"><label className="field"><span>Day</span><input type="date" name="day" defaultValue={day} /></label><button className="quiet">Show</button></form>}>
      {!list.length ? <p className="empty">No lessons are timetabled for you on this day.</p> : <div className="scroll"><table className="ruled"><thead><tr><th>Period</th><th>Class</th><th>Subject</th><th>Teacher</th><th>Register</th><th></th></tr></thead><tbody>
        {list.map((l) => { const mine = can(actor, 'correctAll') || (l.cover_id ?? l.user_id) === actor.id, [tone, label] = STATES[l.state]!
          return <tr key={`${l.period_id}/${l.class_id}/${l.subject_id}`}><td>{l.period}, {clockOf(l.starts_at)}</td><td>{className(l)}</td><td>{l.subject}</td><td>{l.cover ? <>{l.cover}<span className="tag">for {l.teacher}</span></> : l.teacher}</td>
            <td><span className={`s ${tone}`}>{label}</span>{l.taken_at && `, ${l.taken_by} ${clockOf(l.taken_at)}`}{l.versions > 1 && <span className="tag">Changed {l.versions - 1}×</span>}</td>
            <td>{mine && l.state !== 'coming' && <a href={`/lessons?day=${day}&period=${l.period_id}&class=${l.class_id}&subject=${l.subject_id}`}>{l.state === 'missing' ? 'Take it' : 'Open'}</a>}
              {manage && l.state !== 'taken' && <details><summary>Cover</summary><ActionForm action={setCover} submit="Set" quiet className="inline"><input type="hidden" name="day" value={day} /><input type="hidden" name="period_id" value={l.period_id} /><input type="hidden" name="class_id" value={l.class_id} /><input type="hidden" name="subject_id" value={l.subject_id} />
                <select name="user_id" defaultValue={l.cover_id ?? ''} aria-label="Who covers"><option value="">Nobody</option>{staff.filter((s) => s.id !== l.user_id).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></ActionForm></details>}</td></tr> })}</tbody></table></div>}
    </Page>
  )
}
