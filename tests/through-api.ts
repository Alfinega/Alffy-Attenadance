import { spawn } from 'node:child_process'
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { mkdtempSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import WebSocket, { WebSocketServer } from 'ws'

/** Starts the API in a process of its own, because some tests move this process's clock. */
export async function throughApi(folder: string, databaseUrl: string) {
  const p = spawn('node', ['--import', 'tsx', fileURLToPath(import.meta.url), folder, databaseUrl], { stdio: ['ignore', 'pipe', process.env.SHOW ? 'inherit' : 'ignore'], env: { ...process.env, API_LOCAL_TEST: '1' } })
  const url = await new Promise<string>((done, fail) => { p.stdout.once('data', (x) => done(String(x).trim())); p.once('exit', (c) => fail(new Error(`the database API stopped (${c})`))) })
  return { url, close: async () => { p.removeAllListeners('exit'); if (p.exitCode === null) { p.kill(); await new Promise((r) => p.once('exit', r)) } } }
}

const b64 = (x: Buffer | string) => Buffer.from(x).toString('base64url'), sha256 = (x: string) => createHash('sha256').update(x).digest('base64url')
/** Signs what a live deployment of our project would send, as Vercel would. */
function standIn() {
  const vercel = generateKeyPairSync('rsa', { modulusLength: 2048 }), mine = generateKeyPairSync('ed25519'), key = mine.publicKey.export({ format: 'jwk' }).x!
  const prove = (path: string) => {
    const now = Math.floor(Date.now() / 1000), time = String(Date.now()), nonce = b64(randomBytes(16))
    const body = `${b64('{"alg":"RS256"}')}.${b64(JSON.stringify({ iss: 'https://oidc.vercel.com/t', aud: 'https://api.test/db', owner_id: 'team_t', project_id: 'prj_1', environment: 'production', jti: sha256(key), iat: now, exp: now + 3600 }))}`
    const token = `${body}.${b64(sign('sha256', Buffer.from(body), vercel.privateKey))}`
    return { authorization: `Bearer ${token}`, 'x-db-proof': `${key}.${time}.${nonce}.${b64(sign(null, Buffer.from(['alffy-db-1', path, time, nonce, sha256(token)].join('\n')), mine.privateKey))}` }
  }
  return { keys: async () => vercel.publicKey, prove }
}

/**
 * Runs the owner's real database API (its `server` folder) on this computer in front of a test database.
 * Only Vercel's part is played by a stand-in: a small relay adds the signed identity that a live deployment would send.
 */
async function serve(folder: string, databaseUrl: string) {
  const { startApi } = await import(path.resolve(folder, 'server/main.ts')), { keys, prove } = standIn()
  const u = new URL(databaseUrl), settings = mkdtempSync(path.join(tmpdir(), 'api-'))
  writeFileSync(`${settings}/logins.json`, JSON.stringify({ app: { user: u.username, database: u.pathname.slice(1), password: decodeURIComponent(u.password) } }))
  writeFileSync(`${settings}/api.json`, JSON.stringify({
    team: { slug: 't', id: 'team_t' }, audience: 'https://api.test/db', socket: { host: '127.0.0.1', port: Number(u.port) }, limits: JSON.parse(process.env.API_LIMITS ?? '{}'),
    apps: [{ name: 'attendance', projects: ['prj_1'], login: 'app', searchPath: 'public', backends: 5 }],
  }))
  const api = startApi(settings, { keys })
  await new Promise<void>((r) => api.http.listen(0, '127.0.0.1', r))
  const real = `ws://127.0.0.1:${(api.http.address() as AddressInfo).port}/db/connect`
  const relay = new WebSocketServer({ port: 0, host: '127.0.0.1', perMessageDeflate: false })
  await new Promise((r) => relay.once('listening', r))
  relay.on('connection', (app) => {
    app.pause()
    const db = new WebSocket(real, { headers: prove('/db/connect'), perMessageDeflate: false })
    db.on('open', () => app.resume())
    db.on('message', (d) => app.send(d as Buffer)); app.on('message', (d) => db.send(d as Buffer))
    for (const [a, b] of [[db, app], [app, db]] as const) { a.on('close', () => b.close()); a.on('error', () => b.terminate()) }
  })
  console.log(`ws://127.0.0.1:${(relay.address() as AddressInfo).port}`)
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await serve(process.argv[2]!, process.argv[3]!)
