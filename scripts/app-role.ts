import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import pg from 'pg'
import { databaseUrl } from '../src/lib/env'

/** The rights themselves, for whatever the login is called. Shared hosting puts its own prefix in front of names. */
const grants = (role: string) => { if (!/^[a-z_][a-z0-9_]*$/.test(role)) throw new Error('Not a login name'); return readFileSync(new URL('../db/app-role.sql', import.meta.url), 'utf8').replaceAll('attendance_app', role) }
/** For a login the hosting already made: gives it these rights and changes nothing else about it. */
export async function grantTo(ownerUrl: string, role: string) {
  const client = new pg.Client({ connectionString: ownerUrl })
  await client.connect()
  try { await client.query(`begin;${grants(role)};commit`) } finally { await client.end() }
}
/** Makes the app's own database login, or gives it a new password, with rights to attendance and nothing private in the biodata system. */
export async function appRole(ownerUrl: string, password = randomBytes(24).toString('base64url')) {
  const client = new pg.Client({ connectionString: ownerUrl })
  await client.connect()
  try {
    await client.query('begin')
    if (!(await client.query(`select 1 from pg_roles where rolname = 'attendance_app'`)).rowCount) await client.query('create role attendance_app')
    await client.query(`alter role attendance_app login password ${client.escapeLiteral(password)}`)
    await client.query(grants('attendance_app'))
    await client.query('commit')
  } catch (e) { await client.query('rollback'); throw e } finally { await client.end() }
  const url = new URL(ownerUrl)
  url.username = 'attendance_app'; url.password = password
  return url.toString()
}
if (process.argv[1]?.endsWith('app-role.ts') && process.env.APP_ROLE) { await grantTo(databaseUrl('owner'), process.env.APP_ROLE); console.log(`${process.env.APP_ROLE} has the attendance app's rights`) }
else if (process.argv[1]?.endsWith('app-role.ts')) console.log(`Put this in .env.local as DATABASE_URL. It is shown once.\n\n${await appRole(databaseUrl('owner'))}\n`)
