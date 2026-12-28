import { currentActor } from '@/lib/auth'
import { pool } from '@/lib/db'
import { attendanceWorkbook, lessonWorkbook } from '@/lib/services/reports'
import { getSettings } from '@/lib/settings'
import { rangeFrom, reachesOf } from '@/lib/view'

const no = () => new Response('Not found', { status: 404 })
export async function GET(request: Request) {
  const actor = await currentActor()
  if (!actor || actor.mustChangePassword) return no()
  const q = Object.fromEntries(new URL(request.url).searchParams), { from, to } = await rangeFrom(q), { rules } = await getSettings(), { heads, whole } = await reachesOf(actor)
  const send = (data: Buffer, name: string) => new Response(new Uint8Array(data), { headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${name}-${from}-to-${to}.xlsx"`, 'Cache-Control': 'no-store' } })
  if (q.kind === 'lessons') {
    const all = whole ? (await pool().query('select id from public.subjects')).rows.map((s) => s.id as number) : actor.hod
    return all.length ? send(await lessonWorkbook(pool(), actor, rules, { from, to, subjects: all }), 'lessons') : no()
  }
  const c = q.class ? heads.find((h) => String(h.id) === q.class) : undefined
  if ((q.class && !c) || (!q.class && !whole)) return no()
  return send(await attendanceWorkbook(pool(), actor, rules, { from, to, classId: c?.id }), c ? `attendance-${c.level}${c.stream}`.replace(/[^\w-]/g, '') : 'attendance')
}
