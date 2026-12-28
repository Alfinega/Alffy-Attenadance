import { SignOutButton } from '@/client/shell'
import { can, requireActor } from '@/lib/access'
import { getSettings } from '@/lib/settings'
import { reachesOf } from '@/lib/view'

const ROLES = { admin: 'Digital manager', dos: 'Director of Studies', secretary: 'Secretary', teacher: 'Teacher' }
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const actor = await requireActor(), { school } = await getSettings(), { heads, teaches, whole } = await reachesOf(actor)
  const links: [string, string, boolean][] = [
    ['/', 'Today', true], ['/gate', 'Gate', can(actor, 'gate')], ['/lessons', 'My lessons', teaches], ['/flags', 'Follow up', teaches || whole], ['/registers', 'Registers', teaches || whole || actor.hod.length > 0],
    ['/reports', 'Reports', heads.length > 0], ['/reports/lessons', 'Lesson reports', whole || actor.hod.length > 0], ['/cards', 'Cards', can(actor, 'cards')], ['/timetable', 'Timetable', can(actor, 'timetable')],
    ['/setup', 'School decisions', can(actor, 'decide') || can(actor, 'timetable')], ['/activity', 'Activity', can(actor, 'manage')],
  ]
  const title = actor.principal ? 'Principal' : actor.hod.length ? 'Head of department' : actor.gate && !teaches ? 'Gate' : ROLES[actor.role]
  return (
    <div className="book">
      <aside className="spine">
        <a className="school" href="/">{school.name}<br />Attendance</a>
        <nav aria-label="Main">{links.filter((l) => l[2]).map(([href, label]) => <a key={href} href={href}>{label}</a>)}</nav>
        <div className="me"><p>{actor.name}<br /><span>{title}</span></p><a href="/password">Change password</a><SignOutButton>Sign out</SignOutButton></div>
      </aside>
      <main className="page">{children}</main>
    </div>
  )
}
