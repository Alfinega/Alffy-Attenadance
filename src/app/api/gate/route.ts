import { can } from '@/lib/access'
import { handle } from '@/lib/api'
import { pool, UserError } from '@/lib/db'
import { gateSnapshot, receive } from '@/lib/services/gate'
import { getSettings } from '@/lib/settings'

export const GET = (request: Request) => handle(request, async (actor) => {
  if (!can(actor, 'gate')) throw new UserError('Your account isn’t set up for the gate.')
  return gateSnapshot(pool(), actor, (await getSettings()).rules, new URL(request.url).searchParams.get('have'))
})
// Roll calls come here too, so each mark's own rule decides who may send it.
export const POST = (request: Request) => handle(request, async (actor, body) => ({ receipts: await receive(actor, body) }))
