import pg from 'pg'
import { prepareValue } from 'pg/lib/utils'

// A stand-in for pg.Pool that reaches PostgreSQL through the owner's HTTPS database API instead of a direct connection.
// Values travel as the same text PostgreSQL itself uses, so nothing changes in type or precision on the way.
type Reply = { fields: { name: string; type: number }[]; rows: (string | null)[][]; count: number | null; error?: { code?: string; message: string; constraint?: string } ; tx?: string }
export type Result = { rows: Record<string, unknown>[]; rowCount: number | null; command: string }
type Query = string | { text: string; values?: unknown[] }
export class DatabaseError extends Error { constructor(message: string, readonly code?: string, readonly constraint?: string) { super(message) } }

export class HttpPool {
  constructor(private readonly url: string, private readonly key: string) {}
  async send(path: string, body: object, wait = 25_000): Promise<Reply> {
    const post = () => fetch(`${this.url}${path}`, { method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(wait), headers: { authorization: `Bearer ${this.key}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
    let r: Response | undefined
    for (let n = 0; !r || (r.status === 503 && r.headers.get('x-not-run') === '1'); n++) {
      if (n) await new Promise((go) => setTimeout(go, 150 * 2 ** n))
      try { r = await post() } catch (e) {
        // Only a request that never left may be sent again. Anything else might have been stored already.
        const code = (e as { cause?: { code?: string } }).cause?.code
        if (n < 3 && (code === 'ECONNREFUSED' || code === 'ENOTFOUND' || code === 'UND_ERR_CONNECT_TIMEOUT')) continue
        throw new DatabaseError(`The database can’t be reached (${code ?? (e as Error).name})`, '08006')
      }
      if (n >= 3) break
    }
    const reply = (await r!.json().catch(() => null)) as Reply | null
    if (reply?.error) throw new DatabaseError(reply.error.message, reply.error.code, reply.error.constraint)
    if (!r!.ok || !reply) throw new DatabaseError(`The database answered ${r!.status}`, '08006')
    return reply
  }
  async run(q: Query, values: unknown[] | undefined, tx?: string): Promise<Result> {
    const text = typeof q === 'string' ? q : q.text, given = (typeof q === 'string' ? values : (q.values ?? values)) ?? []
    const r = await this.send('/query', { sql: text, params: given.map((v) => { const t = prepareValue(v); return t === null || t === undefined ? null : String(t) }), tx })
    const parse = r.fields.map((f) => pg.types.getTypeParser(f.type, 'text') as (v: string) => unknown)
    return { rows: r.rows.map((row) => Object.fromEntries(row.map((v, i) => [r.fields[i]!.name, v === null ? null : parse[i]!(v)]))), rowCount: r.count, command: text.trim().split(/\s/, 1)[0]!.toUpperCase() }
  }
  query = (q: Query, values?: unknown[]) => this.run(q, values)
  connect = async () => new HttpClient(this)
  on() { return this }
  async end() {}
}
/** One transaction at a time. The API holds a database connection from begin until commit or rollback, and rolls back by itself if it hears nothing. */
class HttpClient {
  private tx: string | undefined
  constructor(private readonly pool: HttpPool) {}
  query = async (q: Query, values?: unknown[]): Promise<Result> => {
    const text = (typeof q === 'string' ? q : q.text).trim().toLowerCase(), done: Result = { rows: [], rowCount: null, command: text.toUpperCase() }
    if (/^(begin|start transaction)\b/.test(text)) { this.tx = (await this.pool.send('/begin', {})).tx; return done }
    if (text === 'commit' || text === 'rollback') { const tx = this.tx; this.tx = undefined; if (tx) await this.pool.send(`/${text}`, { tx }); return done }
    return this.pool.run(q, values, this.tx)
  }
  release = () => { const tx = this.tx; this.tx = undefined; if (tx) void this.pool.send('/rollback', { tx }).catch(() => null) }
}
