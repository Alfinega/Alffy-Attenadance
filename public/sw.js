// Keeps the gate and lesson screens usable without a network. It stores the empty screens and their scripts, never a child's details:
// those stay in the page's own store, which is emptied at sign-out.
const SHELL = 'attendance-shell-v1', PAGES = ['/gate', '/lessons']
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== SHELL) await caches.delete(k)
  await self.clients.claim()
})()))

self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url)
  if (e.request.method !== 'GET' || u.origin !== location.origin) return
  // Built files carry their version in their name, so a stored one is always right.
  if (u.pathname.startsWith('/_next/static/') || u.pathname === '/icon.svg' || u.pathname === '/manifest.webmanifest') return e.respondWith(stored(e.request))
  if (e.request.mode === 'navigate' && PAGES.includes(u.pathname)) e.respondWith(page(u.pathname, e.request))
})
async function stored(request) {
  const cache = await caches.open(SHELL), hit = await cache.match(request)
  if (hit) return hit
  const r = await fetch(request)
  if (r.ok) await cache.put(request, r.clone())
  return r
}
async function page(path, request) {
  const cache = await caches.open(SHELL), old = await cache.match(path)
  const fresh = fetch(request).then(async (r) => {
    // A redirect means signed out. Show it, but keep the stored screen for when the network goes.
    if (r.ok && !r.redirected && r.type !== 'opaqueredirect') await cache.put(path, r.clone())
    return r
  })
  if (!old) return fresh
  // On a slow network the stored screen opens after 4 seconds, and a fresh one is kept for next time.
  const slow = new Promise((resolve) => setTimeout(() => resolve(old), 4000))
  return Promise.race([fresh.catch(() => old), slow])
}
// The page asks for its scripts to be kept as soon as it opens, because the first visit loads them before this file takes over.
self.addEventListener('message', (e) => {
  if (e.data?.type !== 'keep') return
  e.waitUntil((async () => {
    const cache = await caches.open(SHELL)
    await Promise.all(e.data.urls.filter((u) => new URL(u, location.origin).origin === location.origin).map(async (u) => { if (!(await cache.match(u))) { const r = await fetch(u); if (r.ok) await cache.put(u, r) } }))
    if (!(await cache.match(e.data.page))) { const r = await fetch(e.data.page); if (r.ok && !r.redirected) await cache.put(e.data.page, r) }
    e.source?.postMessage({ type: 'kept' })
  })())
})
