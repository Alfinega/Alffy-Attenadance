import { redirect } from 'next/navigation'
import { signIn } from '@/app/actions'
import { ActionForm } from '@/components/form'
import { Field, first, type Search } from '@/components/ui'
import { currentActor } from '@/lib/auth'
import { pool } from '@/lib/db'
import { setupIsOpen } from '@/lib/services/first-admin'
import { getSettings } from '@/lib/settings'

export default async function SignIn({ searchParams }: { searchParams: Search }) {
  const next = first((await searchParams).next)
  if (await currentActor()) redirect(['/gate', '/lessons'].includes(next) ? next : '/')
  const [{ school }, first_time] = await Promise.all([getSettings(), setupIsOpen(pool())])
  return (
    <main className="cover"><div className="cover-label">
      <p>{school.name}</p><h1>Attendance</h1>
      <ActionForm action={signIn} submit="Sign in">
        <input type="hidden" name="next" value={next} />
        <Field label="Email" name="email" type="email" required autoComplete="username" />
        <Field label="Password" name="password" type="password" required autoComplete="current-password" />
      </ActionForm>
      <p className="none">Use the same email and password as the learner records system. The digital manager can give you a new password.</p>
      {first_time && <p><a href="/first-admin">Nobody has an account yet. Create the first administrator</a></p>}
    </div></main>
  )
}
