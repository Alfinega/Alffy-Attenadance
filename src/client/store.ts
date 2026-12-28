'use client'
// A small store on the device, so marks survive a lost network, a closed tab or a flat battery.
// 'queue' holds what the server hasn't confirmed yet. 'cache' holds what the device needs to work alone.
const NAME = 'attendance', VERSION = 1
let opening: Promise<IDBDatabase> | undefined
function open() {
  return (opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open(NAME, VERSION)
    r.onupgradeneeded = () => { r.result.createObjectStore('queue', { keyPath: 'key', autoIncrement: true }); r.result.createObjectStore('cache') }
    r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); resolve(r.result) }
    r.onerror = () => { opening = undefined; reject(r.error) }
    r.onblocked = () => reject(new Error('Close the other attendance tabs'))
  }))
}
async function run<T>(store: 'queue' | 'cache', mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open()
  return new Promise((resolve, reject) => {
    // 'strict' asks the device to have the data on its disk before it says so.
    const t = db.transaction(store, mode, { durability: 'strict' }), r = work(t.objectStore(store))
    t.oncomplete = () => resolve(r.result); t.onerror = t.onabort = () => reject(t.error ?? r.error)
  })
}
export type Queued<T = unknown> = { key: number; kind: 'gate' | 'register'; owner: string; ownerName: string; body: T; error?: string; clash?: { id: string; by: string } }
export const add = (q: Omit<Queued, 'key'>) => run('queue', 'readwrite', (s) => s.add(q)) as Promise<number>
export const put = (q: Queued) => run('queue', 'readwrite', (s) => s.put(q))
export const remove = (key: number) => run('queue', 'readwrite', (s) => s.delete(key))
export const waiting = () => run('queue', 'readonly', (s) => s.getAll()) as Promise<Queued[]>
export const save = (key: string, value: unknown) => run('cache', 'readwrite', (s) => s.put(value, key))
export const load = async <T>(key: string) => ((await run('cache', 'readonly', (s) => s.get(key))) as T | undefined) ?? null
export const forget = (key: string) => run('cache', 'readwrite', (s) => s.delete(key))
export const forgetAll = () => run('cache', 'readwrite', (s) => s.clear())

/** A name for this device, so a report can say which one a mark came from. */
export async function deviceName() {
  let name = await load<string>('device')
  if (!name) { name = `device-${crypto.randomUUID().slice(0, 8)}`; await save('device', name) }
  return name
}
