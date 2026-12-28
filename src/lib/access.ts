import { notFound, redirect } from 'next/navigation'
import { currentActor, type Actor } from './auth'
import { one, pool, rows, UserError, type Db } from './db'

// One table says who may do what across the school. Teachers are further limited to the classes they are given.
const CAN = {
  seeAll: (a) => ['admin', 'dos', 'secretary'].includes(a.role) || a.principal,
  correctAll: (a) => ['admin', 'dos'].includes(a.role),
  excuseAll: (a) => ['admin', 'dos', 'secretary'].includes(a.role),
  gate: (a) => a.gate || a.role === 'admin',
  timetable: (a) => ['admin', 'dos'].includes(a.role),
  cards: (a) => ['admin', 'secretary'].includes(a.role),
  schoolReport: (a) => ['admin', 'dos'].includes(a.role) || a.principal,
  decide: (a) => a.role === 'admin' || a.principal,
  manage: (a) => a.role === 'admin',
} satisfies Record<string, (a: Actor) => boolean>
export type Permission = keyof typeof CAN
export const can = (actor: Actor, p: Permission) => CAN[p](actor)

/** For pages: sends people to sign in, or shows "not found" for what isn't theirs. */
export async function requireActor(permission?: Permission) {
  const actor = await currentActor()
  if (!actor) redirect('/sign-in')
  if (actor.mustChangePassword) redirect('/password')
  if (permission && !can(actor, permission)) notFound()
  return actor
}
/** For actions: the same check, repeated on every change, whatever the page showed. */
export async function actorFor(permission?: Permission) {
  const actor = await currentActor()
  if (!actor) throw new UserError('You’ve been signed out. Sign in again, then retry.')
  if (actor.mustChangePassword) throw new UserError('Choose your own password first.')
  if (permission && !can(actor, permission)) throw new UserError('Your account can’t do that.')
  return actor
}

export type ClassReach = { view: boolean; head: boolean; subjects: number[] }
/** What an actor may see of one class in one year. head = its class teacher, or someone who sees every class. */
export async function classReach(db: Db, actor: Actor, classId: number, year: number): Promise<ClassReach> {
  const own = await rows<{ subject_id: number | null }>(db, 'select subject_id from public.teaching where user_id = $1 and class_id = $2 and academic_year = $3', [actor.id, classId, year])
  const all = can(actor, 'seeAll'), head = all || own.some((t) => t.subject_id === null)
  return { view: head || own.length > 0, head, subjects: own.flatMap((t) => (t.subject_id ? [t.subject_id] : [])) }
}
/** The classes someone is class teacher of, or every class for those who see the whole school. */
export const headClasses = (db: Db, actor: Actor, year: number) =>
  rows<{ id: number; level: string; stream: string }>(db, `select c.id, c.level, c.stream from public.classes c
    where $1 or exists (select 1 from public.teaching t where t.class_id = c.id and t.user_id = $2 and t.academic_year = $3 and t.subject_id is null)
    order by c.level, c.stream`, [can(actor, 'seeAll'), actor.id, year])

/** The learner's class in a year, if this person may see that learner's days: the class teacher or someone who sees every class. */
export async function learnerFor(db: Db, actor: Actor, studentId: number, year: number) {
  const s = await one<{ id: number; name: string; admission_no: string | null; residence: string | null; status: string; class_id: number; level: string; stream: string; enrolment_id: number }>(db,
    `select s.id, s.name, s.admission_no, s.residence, s.status, e.class_id, c.level, c.stream, e.id enrolment_id from public.students s
     join public.enrolments e on e.student_id = s.id and e.academic_year = $2 join public.classes c on c.id = e.class_id where s.id = $1`, [studentId, year])
  return s && (await classReach(db, actor, s.class_id, year)).head ? s : null
}
export const className = (c: { level: string; stream: string }) => `${c.level} ${c.stream}`.trim()
