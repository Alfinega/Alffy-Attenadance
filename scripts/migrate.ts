import { randomBytes } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import pg from 'pg'
import { databaseUrl } from '../src/lib/env'

const dir = new URL('../db/migrations/', import.meta.url)
/** Adds what's missing to the "attendance" schema. The biodata system's own tables are never changed. */
export async function migrate(url: string) {
  const client = new pg.Client({ connectionString: url })
  await client.connect()
  try {
    await client.query('select pg_advisory_lock(7202611)') // the same lock as the biodata system, so the two never migrate at once
    await client.query('create schema if not exists attendance')
    await client.query('create table if not exists attendance.schema_migrations (name text primary key, applied_at timestamptz not null default now())')
    const done = new Set((await client.query('select name from attendance.schema_migrations')).rows.map((r) => r.name as string)), applied: string[] = []
    for (const name of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
      if (done.has(name)) continue
      await client.query('begin')
      try {
        await client.query(readFileSync(new URL(name, dir), 'utf8'))
        await client.query('insert into attendance.schema_migrations (name) values ($1)', [name])
        await client.query('commit')
      } catch (e) {
        await client.query('rollback')
        throw new Error(`${name} failed and was rolled back: ${(e as Error).message}`)
      }
      applied.push(name)
    }
    await client.query(`insert into attendance.app_secret (name, value) values ('auth', $1) on conflict do nothing`, [randomBytes(48).toString('base64url')])
    return applied
  } finally { await client.end() }
}
if (process.argv[1]?.endsWith('migrate.ts')) {
  const applied = await migrate(databaseUrl('owner'))
  console.log(applied.length ? `Applied ${applied.join(', ')}` : 'Database is up to date')
}
