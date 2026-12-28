import { z } from 'zod'
import { currentActor, type Actor } from './auth'
import { UserError } from './db'
import { firstMessage } from './schemas'

const say = (status: number, body: unknown) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
const LARGEST = 1_000_000

/** Every device request: signed in, sent from this site's own pages, and answered in JSON the page understands. */
export async function handle(request: Request, work: (actor: Actor, body: unknown) => Promise<unknown>): Promise<Response> {
  try {
    let body: unknown
    if (request.method !== 'GET') {
      const site = request.headers.get('sec-fetch-site'), origin = request.headers.get('origin'), host = request.headers.get('x-forwarded-host') ?? request.headers.get('host')
      if ((site && site !== 'same-origin') || !origin || new URL(origin).host !== host) return say(403, { error: 'Open this from the attendance site.' })
      if (!request.headers.get('content-type')?.startsWith('application/json')) return say(415, { error: 'Send JSON.' })
      const raw = await request.text()
      if (raw.length > LARGEST) return say(413, { error: 'Too much at once.' })
      try { body = JSON.parse(raw) } catch { return say(400, { error: 'That can’t be read.' }) }
    }
    const actor = await currentActor()
    if (!actor || actor.mustChangePassword) return say(401, { error: 'Sign in again.' })
    return say(200, await work(actor, body))
  } catch (e) {
    if (e instanceof UserError) return say(422, { ok: false, error: e.message })
    if (e instanceof z.ZodError) return say(422, { ok: false, error: firstMessage(e) })
    console.error(e)
    return say(500, { error: 'Something went wrong. Nothing was lost.' })
  }
}
