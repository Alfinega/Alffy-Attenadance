import { after } from 'node:test'
import pg from 'pg'
import type { Actor, Role } from '../src/lib/auth'
import { appRole } from '../scripts/app-role'
import { migrate } from '../scripts/migrate'
import { addSample, installBiodata } from '../scripts/sample'
import { fakeApi } from './fake-api'

const base = process.env.TEST_DATABASE_URL ?? 'postgres://postgres@localhost:5433/postgres'
/** A new database per test file, dropped afterwards. The app connects with its own restricted login; `owner` is for setting up and looking. */
export async function freshDatabase(name: string, sample: Partial<Parameters<typeof addSample>[1]> = {}) {
  const u = new URL(base), admin = new pg.Client({ connectionString: base })
  if (!['localhost', '127.0.0.1'].includes(u.hostname)) throw new Error('Tests only run against a local database')
  await admin.connect()
  const drop = async () => { await admin.query('select pg_terminate_backend(pid) from pg_stat_activity where datname = $1', [name]); await admin.query(`drop database if exists ${name}`) }
  await drop()
  await admin.query(`create database ${name}`)
  u.pathname = `/${name}`
  await installBiodata(u.toString())
  await migrate(u.toString())
  const url = await appRole(u.toString(), 'only-for-local-tests')
  process.env.DATABASE_URL = url
  // With THROUGH_API=1 every test goes through a copy of the database API instead of a direct connection.
  const api = process.env.THROUGH_API ? await fakeApi(url, 'only-for-local-tests') : null
  if (api) { process.env.DATABASE_API_URL = api.url; process.env.DATABASE_API_KEY = 'only-for-local-tests' }
  const owner = new pg.Pool({ connectionString: u.toString(), max: 2 }).on('error', () => {})
  const c = await owner.connect()
  const school = await addSample(c as unknown as pg.Client, { perClass: 8, levels: ['S1'], streams: ['East', 'West'], password: 'practice only password', ...sample })
  c.release()
  const close = async () => {
    await (await import('../src/lib/db')).pool().end()
    await api?.close()
    await owner.end()
    await drop()
    await admin.end()
  }
  return { owner, ownerUrl: u.toString(), url, school, close }
}
export const cleanUp = (d: { close: () => Promise<void> }) => after(() => d.close())
export const actor = (id: string, role: Role = 'teacher', more: Partial<Actor> = {}): Actor => ({ id, name: id, email: `${id}@example.test`, role, mustChangePassword: false, gate: false, principal: false, hod: [], ...more })
export const staff = {
  manager: actor('manager', 'admin'), director: actor('director', 'dos'), secretary: actor('secretary', 'secretary'), principal: actor('principal', 'teacher', { principal: true }),
  gate: actor('gate', 'teacher', { gate: true }), gate2: actor('gate2', 'teacher', { gate: true }), classteacher: actor('classteacher'), maths: actor('maths'), physics: actor('physics'), english: actor('english'),
}
