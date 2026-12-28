'use client'
import { deviceName, put, remove, waiting, type Queued } from './store'

// Sends what's waiting, a batch at a time. A mark leaves the device only after the server has answered for that mark by its id.
export type Net = 'ok' | 'offline' | 'signed-out'
export class SignedOut extends Error {}

export async function call<T>(url: string, init: RequestInit = {}, wait = 15_000): Promise<T> {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(wait), headers: { 'Content-Type': 'application/json' }, cache: 'no-store', credentials: 'same-origin' })
  if (r.status === 401) throw new SignedOut()
  if (!r.ok && r.status !== 409 && r.status !== 422) throw new Error(`The server answered ${r.status}`)
  return (await r.json()) as T
}
const chunk = 100
let busy: Promise<Net> | undefined
/** One send at a time in this tab. Two tabs sending the same marks is harmless, because the server knows each id. */
export const flush = (me: string | null) => (busy ??= send(me).finally(() => { busy = undefined }))

async function send(me: string | null): Promise<Net> {
  try {
    const all = (await waiting()).filter((q) => !q.error)
    if (!all.length) return 'ok'
    const device = await deviceName()
    // A roll call or a register goes only from the person who took it. Gate marks may go from any gate colleague.
    const mine = (q: Queued) => me !== null && (q.owner === me || (q.kind === 'gate' && (q.body as { type: string }).type !== 'roll'))
    const gate = all.filter((q) => q.kind === 'gate' && mine(q))
    for (let i = 0; i < gate.length; i += chunk) {
      const part = gate.slice(i, i + chunk)
      const { receipts } = await call<{ receipts: { id: string; ok: boolean; error?: string }[] }>('/api/gate', { method: 'POST', body: JSON.stringify({ device, items: part.map((q) => q.body) }) })
      const answered = new Map<string, { ok: boolean; error?: string }>()
      for (const [n, r] of receipts.entries()) if (part[n] && (part[n]!.body as { id: string }).id === r.id) answered.set(String(part[n]!.key), r)
      for (const q of part) { const a = answered.get(String(q.key)); if (a?.ok) await remove(q.key); else if (a) await put({ ...q, error: a.error ?? 'Refused' }) }
    }
    for (const q of all.filter((x) => x.kind === 'register' && mine(x))) {
      const r = await call<{ ok: boolean; error?: string; clash?: Queued['clash'] }>('/api/lessons', { method: 'POST', body: JSON.stringify({ ...(q.body as object), device }) })
      if (r.ok) await remove(q.key); else await put({ ...q, error: r.error ?? 'Refused', clash: r.clash })
    }
    return 'ok'
  } catch (e) { return e instanceof SignedOut ? 'signed-out' : 'offline' }
}
