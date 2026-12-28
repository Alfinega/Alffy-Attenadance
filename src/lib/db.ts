import pg from 'pg'
import { apiPool } from './alffy-db'
import { databaseUrl } from './env'

// Dates and times of day stay as text, and whole-number counts become numbers.
pg.types.setTypeParser(1082, (v) => v)
pg.types.setTypeParser(1083, (v) => v.slice(0, 5))
pg.types.setTypeParser(1700, (v) => Number(v))
pg.types.setTypeParser(20, (v) => Number(v))

export type Db = Pick<pg.Pool, 'query'>
const store = globalThis as unknown as { attendancePool?: pg.Pool }
export function pool() {
  if (!store.attendancePool) {
    const api = process.env.ALFFY_DB_URL
    // The database API knows this app by the identity Vercel gives it. A ws:// address can only be this computer (tests), where there is none to give.
    const p = api ? apiPool({ url: api, ...(api.startsWith('ws://') && { proof: async () => ({}) }) }) : new pg.Pool({ connectionString: databaseUrl(), max: 5, idleTimeoutMillis: 5000 })
    // A connection can be cut when the network or the database drops, while waiting or in the middle of a change. Without these two lines Node stops the whole app.
    p.on('error', (e) => console.error('Database connection lost:', e.message))
    p.on('connect', (c) => { c.on('error', () => {}) })
    store.attendancePool = p
  }
  return store.attendancePool
}

export async function rows<T>(db: Db, sql: string, params: unknown[] = []): Promise<T[]> {
  return (await db.query(sql, params)).rows as T[]
}
export async function one<T>(db: Db, sql: string, params: unknown[] = []): Promise<T | undefined> {
  return (await rows<T>(db, sql, params))[0]
}
export async function tx<T>(fn: (db: Db) => Promise<T>): Promise<T> {
  const client = await pool().connect()
  let cut = false
  try {
    await client.query('begin')
    const result = await fn(client)
    await client.query('commit')
    return result
  } catch (e) {
    // If the connection itself is gone, PostgreSQL has already undone everything. The first error is the one that matters.
    await client.query('rollback').catch(() => { cut = true })
    throw e
  } finally { client.release(cut) }
}
/** A mistake the person can fix. Its message is shown as it stands; any other error is not. */
export class UserError extends Error {}
export const isUniqueViolation = (e: unknown) => (e as pg.DatabaseError)?.code === '23505'
