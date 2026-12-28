// A small copy of the database API's rules, for tests. It answers on this computer only.
import { randomUUID } from 'node:crypto'
import http from 'node:http'
import pg from 'pg'

const asText = { getTypeParser: () => (v: string) => v } as unknown as pg.CustomTypesConfig
export async function fakeApi(databaseUrl: string, key: string) {
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 8 }).on('error', () => {}), open = new Map<string, { client: pg.PoolClient; timer: NodeJS.Timeout }>()
  const close = async (id: string, how: 'commit' | 'rollback') => { const t = open.get(id); if (!t) throw Object.assign(new Error('That transaction has ended'), { code: '25P01' }); open.delete(id); clearTimeout(t.timer); try { await t.client.query(how) } finally { t.client.release() } }
  const server = http.createServer(async (req, res) => {
    const say = (status: number, body: object) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)) }
    let raw = ''; for await (const x of req) raw += x
    if (req.headers.authorization !== `Bearer ${key}`) return say(401, { error: { message: 'Wrong key' } })
    const b = JSON.parse(raw || '{}') as { sql: string; params: (string | null)[]; tx?: string }, empty = { fields: [], rows: [], count: null }
    try {
      if (req.url === '/begin') { const client = await pool.connect(), tx = randomUUID(); await client.query('begin'); open.set(tx, { client, timer: setTimeout(() => void close(tx, 'rollback').catch(() => null), 10_000) }); return say(200, { ...empty, tx }) }
      if (req.url === '/commit' || req.url === '/rollback') { await close(b.tx!, req.url.slice(1) as 'commit'); return say(200, empty) }
      if (b.tx && !open.has(b.tx)) throw Object.assign(new Error('That transaction has ended'), { code: '25P01' })
      const r = await (b.tx ? open.get(b.tx)!.client : pool).query({ text: b.sql, values: b.params, rowMode: 'array', types: asText })
      say(200, { fields: r.fields.map((f) => ({ name: f.name, type: f.dataTypeID })), rows: r.rows, count: r.rowCount })
    } catch (e) { const x = e as pg.DatabaseError; say(422, { error: { code: x.code, message: x.message, constraint: x.constraint } }) }
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  return { url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, close: async () => { server.closeAllConnections(); server.close(); for (const t of open.values()) { clearTimeout(t.timer); t.client.release(true) } await pool.end() } }
}
