import assert from 'node:assert/strict'
import test from 'node:test'
import { one, pool, tx } from '../src/lib/db'
import { cleanUp, freshDatabase } from './helpers'

const d = await freshDatabase('att_t_cut')
cleanUp(d)
const pause = () => new Promise((r) => setTimeout(r, 150))
const user = new URL(d.url).username
const cutAll = () => d.owner.query('select pg_terminate_backend(pid) from pg_stat_activity where usename = $1 and datname = current_database()', [user])

test('a connection cut in the middle of a change: nothing is stored, and the app keeps running', async () => {
  await assert.rejects(tx(async (db) => {
    await db.query(`insert into attendance.setting (key, value, decided_by) values ('cut', '1', 'test')`)
    await cutAll(); await pause()
    await db.query('select 1')
  }))
  assert.equal((await d.owner.query(`select count(*)::int n from attendance.setting where key = 'cut'`)).rows[0].n, 0)
  assert.equal((await one<{ n: number }>(pool(), 'select 1 as n'))?.n, 1)
})
test('a waiting connection that was cut is replaced', async () => {
  await one(pool(), 'select 1'); await cutAll(); await pause()
  assert.equal((await one<{ n: number }>(pool(), 'select 2 as n'))?.n, 2)
})
