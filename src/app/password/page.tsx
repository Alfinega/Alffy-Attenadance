import { redirect } from 'next/navigation'
import { changePassword } from '@/app/actions'
import { ActionForm } from '@/components/form'
import { Field } from '@/components/ui'
import { currentActor } from '@/lib/auth'

export default async function Password() {
  const actor = await currentActor()
  if (!actor) redirect('/sign-in')
  return (
    <main className="cover"><div className="cover-label">
      <h1>{actor.mustChangePassword ? 'Choose your own password' : 'Change password'}</h1>
      <p>It changes for the learner records system too, because both use the same account.</p>
      <ActionForm action={changePassword} submit="Change password">
        <Field label="Password now" name="current" type="password" required autoComplete="current-password" />
        <Field label="New password" name="next" type="password" required autoComplete="new-password" hint="At least 12 characters" />
        <Field label="New password again" name="again" type="password" required autoComplete="new-password" />
      </ActionForm>
      {!actor.mustChangePassword && <a href="/">Back</a>}
    </div></main>
  )
}
