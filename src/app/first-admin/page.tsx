import { notFound } from 'next/navigation'
import { firstAdmin } from '@/app/actions'
import { ActionForm } from '@/components/form'
import { Field } from '@/components/ui'
import { pool } from '@/lib/db'
import { setupIsOpen } from '@/lib/services/first-admin'

/** Only there until the first administrator exists. After that the address says "not found". */
export default async function FirstAdmin() {
  if (!(await setupIsOpen(pool()))) notFound()
  return (
    <main className="cover"><div className="cover-label">
      <h1>First administrator</h1>
      <p>This makes the digital manager’s account. It works once.</p>
      <ActionForm action={firstAdmin} submit="Create my account">
        <Field label="Set-up code" name="code" type="password" required autoComplete="off" />
        <Field label="Your name" name="name" required autoComplete="name" />
        <Field label="Email" name="email" type="email" required autoComplete="username" />
        <Field label="Password, 12 characters or more" name="password" type="password" required autoComplete="new-password" />
        <Field label="The same password again" name="again" type="password" required autoComplete="new-password" />
      </ActionForm>
      <p className="none">The set-up code is SETUP_CODE in this site’s own hosting settings.</p>
    </div></main>
  )
}
