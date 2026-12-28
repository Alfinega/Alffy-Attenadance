'use client'
import { useState, type ReactNode } from 'react'
import { forgetAll, remove, waiting, type Queued } from './store'
import type { Net } from './sync'
import { signOut } from '@/app/actions'

export function Bar({ title, name, net, queue, ready, broken, next, me }: { title: string; name: string | null; net: Net | 'checking'; queue: Queued[]; ready: boolean; broken: boolean; next: string; me: string | null }) {
  const n = queue.filter((q) => !q.error).length, stuck = me ? queue.filter((q) => !q.error && q.owner !== me && (q.kind === 'register' || (q.body as { type?: string }).type === 'roll')) : []
  const some = `${n} ${n === 1 ? 'record' : 'records'}`
  return (
    <>
      <header className="bar">
        <a href="/">{title}</a>
        <p className={`net ${net}`} role="status">
          {broken ? 'This device can’t keep records'
            : net === 'signed-out' ? <>Signed out. {n > 0 && `${some} kept here. `}<a href={`/sign-in?next=${next}`}>Sign in to send</a></>
            : net === 'offline' ? (n ? `No connection. ${some} kept on this device` : 'No connection. You can carry on')
            : n ? `Sending ${some}` : net === 'checking' ? 'Connecting' : ready ? 'Connected. Everything is sent' : 'Connected'}
        </p>
        <SignOutButton>{name ? `${name}: sign out` : 'Sign out'}</SignOutButton>
      </header>
      {broken && <p className="alarm" role="alert">Nothing can be saved on this device, so it isn’t safe to use. Leave private browsing, or free some space, then open this page again. Use the paper sheet until then.</p>}
      {stuck.length > 0 && <p className="notice">{stuck[0]!.ownerName} has {stuck.length === 1 ? 'a register' : `${stuck.length} registers`} waiting on this device. {stuck[0]!.ownerName} must sign in here to send {stuck.length === 1 ? 'it' : 'them'}.</p>}
    </>
  )
}

/** Signing out empties the learner list from the device, and won't happen while anything is still waiting. */
export function SignOutButton({ children, className = 'link' }: { children: ReactNode; className?: string }) {
  const [said, setSaid] = useState('')
  return (
    <>
      <button className={className} onClick={async () => {
        const n = (await waiting().catch(() => [])).length
        if (n) { setSaid(`${n} ${n === 1 ? 'record is' : 'records are'} still on this device. Open the gate or lessons page until they’re sent, then sign out.`); return }
        // Without a network this would empty the device and leave the gate with no learners and no way back in.
        if (!(await fetch('/sign-in', { method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout(10_000) }).then((r) => r.ok, () => false))) { setSaid('There’s no connection, so you can’t sign out yet. This device would lose its learner list.'); return }
        await forgetAll().catch(() => null)
        await signOut()
      }}>{children}</button>
      {said && <p className="alarm" role="alert">{said}</p>}
    </>
  )
}

export function Refused({ queue, describe, look, extra }: { queue: Queued[]; describe: (q: Queued) => string; look: () => Promise<unknown>; extra?: (q: Queued) => ReactNode }) {
  const bad = queue.filter((q) => q.error)
  if (!bad.length) return null
  return (
    <section className="refused"><h2>Not accepted ({bad.length})</h2>
      <ul>{bad.map((q) => <li key={q.key}><p><b>{describe(q)}</b><br />{q.error}</p><div className="actions">{extra?.(q)}
        <button className="quiet" onClick={async () => { if (confirm('Remove this from the device? It isn’t stored anywhere else.')) { await remove(q.key); await look() } }}>Remove</button></div></li>)}</ul>
    </section>
  )
}
