import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import pg from 'pg'
import { databaseUrl } from '../src/lib/env'

/** Makes the app's own database login, or gives it a new password, with rights to attendance and nothing private in the biodata system. */
export async function appRole(ownerUrl: string, password = randomBytes(24).toString('base64url')) {
  const client = new pg.Client({ connectionString: ownerUrl })
  await client.connect()
  try {
    await client.query('begin')
    if (!(await client.query(`select 1 from pg_roles where rolname = 'attendance_app'`)).rowCount) await client.query('create role attendance_app')
    await client.query(`alter role attendance_app login password ${client.escapeLiteral(password)}`)
    await client.query(readFileSync(new URL('../db/app-role.sql', import.meta.url), 'utf8'))
    await client.query('commit')
  } catch (e) { await client.query('rollback'); throw e } finally { await client.end() }
  const url = new URL(ownerUrl)
  url.username = 'attendance_app'; url.password = password
  return url.toString()
}
if (process.argv[1]?.endsWith('app-role.ts')) console.log(`Put this in .env.local as DATABASE_URL. It is shown once.\n\n${await appRole(databaseUrl('owner'))}\n`)
