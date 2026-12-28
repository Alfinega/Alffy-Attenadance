import pg from 'pg'
import { databaseUrl } from './env'
import { HttpPool } from './http-pool'

// Dates and times of day stay as text, and whole-number counts become numbers.
pg.types.setTypeParser(1082, (v) => v)
pg.types.setTypeParser(1083, (v) => v.slice(0, 5))
pg.types.setTypeParser(1700, (v) => Number(v))
pg.types.setTypeParser(20, (v) => Number(v))

export type Db = Pick<pg.Pool, 'query'>
const store = globalThis as unknown as { attendancePool?: pg.Pool }
export function pool() {
  const api = process.env.DATABASE_API_URL
  if (!store.attendancePool && api) {
    if (!process.env.DATABASE_API_KEY) throw new Error('DATABASE_API_KEY is missing')
    store.attendancePool = new HttpPool(api.replace(/\/$/, ''), process.env.DATABASE_API_KEY) as unknown as pg.Pool
  }
  if (!store.attendancePool) {
    store.attendancePool = new pg.Pool({ connectionString: databaseUrl(), max: 5, idleTimeoutMillis: 5000 })
    // A waiting connection can be cut when the network or the database drops. The next query opens a new one.
    store.attendancePool.on('error', (e) => console.error('Database connection lost:', e.message))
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
  try {
    await client.query('begin')
    const result = await fn(client)
    await client.query('commit')
    return result
  } catch (e) {
    await client.query('rollback')
    throw e
  } finally { client.release() }
}
/** A mistake the person can fix. Its message is shown as it stands; any other error is not. */
export class UserError extends Error {}
export const isUniqueViolation = (e: unknown) => (e as pg.DatabaseError)?.code === '23505'
