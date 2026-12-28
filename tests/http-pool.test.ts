import assert from 'node:assert/strict'
import http from 'node:http'
import { test } from 'node:test'
import pg from 'pg'
import { HttpPool } from '../src/lib/http-pool'
import { cleanUp, freshDatabase } from './helpers'
import { fakeApi } from './fake-api'

const d = await freshDatabase('att_t_http', { perClass: 1 }); cleanUp(d)
const api = await fakeApi(d.ownerUrl, 'k'), web = new HttpPool(api.url, 'k'), direct = new pg.Pool({ connectionString: d.ownerUrl, max: 1 }).on('error', () => {})

test('values come back exactly as they do over a direct connection', async () => {
  const q = `select $1::int a, $2::text b, $3::timestamptz c, $4::jsonb d, $5::int[] e, $6::text[] f, $7::boolean g, $8::date h, $9::numeric i, null::int j, count(*) k, $10::uuid l, '08:05:00'::time m from generate_series(1, 3)`
  const p = [7, 'Zoë “quoted” \\ \n line', new Date('2026-12-28T05:06:07.089Z'), { a: [1, null, 'x"y'] }, [3, 1, 2], ['a,b', '{c}', null, 'd"e'], false, '2027-02-01', 12.5, '7f3a2c1e-0b1d-4c55-9c0e-5a1b2c3d4e5f']
  assert.deepEqual((await web.query(q, p)).rows, (await direct.query(q, p)).rows)
})
test('errors keep their code, and a wrong key gets nothing', async () => {
  await assert.rejects(web.query('insert into public.classes (level) select level from public.classes limit 1'), (e: { code?: string }) => e.code === '23505')
  await assert.rejects(new HttpPool(api.url, 'wrong').query('select 1'), /Wrong key/)
})
test('a transaction is all or nothing, and one that is let go is rolled back', async () => {
  const n = async () => Number((await direct.query(`select count(*) n from public.classes where level like 'T%'`)).rows[0].n)
  let c = await web.connect(); await c.query('begin'); await c.query(`insert into public.classes (level) values ('T1')`); assert.equal(await n(), 0); await c.query('commit'); c.release(); assert.equal(await n(), 1)
  c = await web.connect(); await c.query('begin'); await c.query(`insert into public.classes (level) values ('T2')`); c.release(); await new Promise((r) => setTimeout(r, 200)); assert.equal(await n(), 1)
})
test('sent again only when it certainly never ran', async () => {
  let hits = 0, mode: 'busy' | 'cut' = 'busy'
  const s = http.createServer((req, res) => { hits++; if (mode === 'cut') return void req.socket.destroy(); if (hits < 3) { res.writeHead(503, { 'x-not-run': '1' }); return void res.end('{}') } res.end(JSON.stringify({ fields: [], rows: [], count: 1 })) })
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r)); const p = new HttpPool(`http://127.0.0.1:${(s.address() as { port: number }).port}`, 'k')
  assert.equal((await p.query('insert')).rowCount, 1); assert.equal(hits, 3)
  hits = 0; mode = 'cut'; await assert.rejects(p.query('insert'), /can’t be reached/); assert.equal(hits, 1); s.closeAllConnections(); s.close()
})
test('close', async () => { await api.close(); await direct.end() })
