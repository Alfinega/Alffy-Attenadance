'use client'
import { startTransition, useActionState, useEffect, useRef, type ReactNode } from 'react'
import type { State } from '@/app/actions'

type Action = (state: State, form: FormData) => Promise<State>

/** A form that keeps what was typed when something is wrong, and says what happened. */
export function ActionForm({ action, submit, children, confirm, reset, quiet, className, danger }: {
  action: Action; submit: string; children?: ReactNode; confirm?: string; reset?: boolean; quiet?: boolean; className?: string; danger?: boolean
}) {
  const [state, run, pending] = useActionState(action, null)
  const form = useRef<HTMLFormElement>(null), said = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (state?.ok && reset) form.current?.reset()
    if (state?.error) said.current?.scrollIntoView({ block: 'nearest' })
  }, [state, reset])
  return (
    <form ref={form} action={run} className={className} onSubmit={(e) => {
      e.preventDefault()
      if (confirm && !window.confirm(confirm)) return
      const data = new FormData(e.currentTarget)
      startTransition(() => run(data))
    }}>
      {children}
      <div className="form-end">
        <button className={danger ? 'danger' : quiet ? 'quiet' : ''} disabled={pending}>{pending ? 'Saving' : submit}</button>
        <Said state={state} ref={said} />
      </div>
    </form>
  )
}

export function Said({ state, ref }: { state: State; ref?: React.Ref<HTMLDivElement> }) {
  return (
    <div ref={ref} role="status" className="said">
      {state?.error && <p className="error">{state.error}</p>}
      {state?.ok && <p className="ok">{state.ok}</p>}
    </div>
  )
}

export const PrintButton = ({ children }: { children: ReactNode }) => <button onClick={() => window.print()}>{children}</button>

export function TickAll({ name }: { name: string }) {
  return <input type="checkbox" defaultChecked aria-label="Tick everyone" onChange={(e) => {
    document.querySelectorAll<HTMLInputElement>(`input[name="${name}"]`).forEach((box) => { box.checked = e.target.checked })
  }} />
}
