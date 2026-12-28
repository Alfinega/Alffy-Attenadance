'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import { load, save, waiting, type Queued } from './store'
import { flush, type Net } from './sync'

/** Registers the offline helper, sends what's waiting, and keeps the page told about both. */
export function useDevice(page: string, me: string | null, refresh: () => Promise<Net>) {
  const [queue, setQueue] = useState<Queued[]>([]), [net, setNet] = useState<Net | 'checking'>('checking'), [ready, setReady] = useState(false), [broken, setBroken] = useState(false)
  const latest = useRef({ me, refresh }); latest.current = { me, refresh }

  const look = useCallback(async () => { const q = await waiting(); setQueue(q); return q }, [])
  const sync = useCallback(async (andRefresh = false) => {
    try {
      const before = (await look()).filter((q) => !q.error).length
      let state = await flush(latest.current.me)
      const after = (await look()).filter((q) => !q.error).length
      if (state === 'ok' && (andRefresh || after < before)) state = await latest.current.refresh()
      setNet(state)
    } catch { setBroken(true) }
  }, [look])

  useEffect(() => {
    void sync(true)
    void navigator.storage?.persist?.().catch(() => false)
    const soon = setInterval(() => void waiting().then((q) => { if (q.some((x) => !x.error)) void sync() }).catch(() => setBroken(true)), 8000)
    const often = setInterval(() => void sync(true), 120_000), now = () => void sync(true), gone = () => setNet('offline')
    addEventListener('online', now); addEventListener('offline', gone)
    const seen = () => { if (document.visibilityState === 'visible') now() }
    document.addEventListener('visibilitychange', seen)
    return () => { clearInterval(soon); clearInterval(often); removeEventListener('online', now); removeEventListener('offline', gone); document.removeEventListener('visibilitychange', seen) }
  }, [sync])

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return
    const said = (e: MessageEvent) => { if (e.data?.type === 'kept') setReady(true) }
    navigator.serviceWorker.addEventListener('message', said)
    void (async () => {
      await navigator.serviceWorker.register('/sw.js').catch(() => null)
      const reg = await navigator.serviceWorker.ready
      await import('jsqr') // the camera reader has to be on the device before the network goes
      const urls = [...new Set([...performance.getEntriesByType('resource').map((r) => r.name), ...[...document.querySelectorAll('script[src]')].map((s) => (s as HTMLScriptElement).src)])].filter((u) => u.includes('/_next/static/') || u.endsWith('/icon.svg'))
      reg.active?.postMessage({ type: 'keep', page, urls })
    })()
    return () => navigator.serviceWorker.removeEventListener('message', said)
  }, [page])
  return { queue, net, ready, broken, setBroken, look, sync }
}

/** Reads what this device kept, for opening without a network. */
export const kept = <T,>(key: string) => load<T>(key).catch(() => null)
export const keep = (key: string, value: unknown) => save(key, value)
