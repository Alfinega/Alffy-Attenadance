import { cache } from 'react'
import { headers } from 'next/headers'
import { betterAuth } from 'better-auth'
import { nextCookies } from 'better-auth/next-js'
import { admin } from 'better-auth/plugins'
import { one, pool, rows } from './db'
import { siteUrl } from './env'

// The accounts are the biodata system's. People use the same email and password here, and are added or switched off there.
async function build() {
  const secret = (await one<{ value: string }>(pool(), `select value from attendance.app_secret where name = 'auth'`))?.value
  if (!secret) throw new Error('No sign-in secret. Run npm run db:migrate')
  const url = siteUrl()
  return betterAuth({
    secret, baseURL: url, database: pool(), telemetry: { enabled: false },
    // There is no /api/auth route: accounts are only reached through this app's own server actions.
    emailAndPassword: { enabled: true, disableSignUp: true, minPasswordLength: 12, maxPasswordLength: 128 },
    // Long enough for a gate shift from opening to closing.
    session: { expiresIn: 60 * 60 * 14, disableSessionRefresh: true },
    advanced: { useSecureCookies: url.startsWith('https'), cookiePrefix: 'attendance' },
    plugins: [admin({ defaultRole: 'teacher' }), nextCookies()],
  })
}
let instance: ReturnType<typeof build> | undefined
export const getAuth = () => (instance ??= build().catch((e) => { instance = undefined; throw e }))

export type Role = 'admin' | 'dos' | 'secretary' | 'teacher'
export type Actor = { id: string; name: string; email: string; role: Role; mustChangePassword: boolean; gate: boolean; principal: boolean; hod: number[] }

export async function dutiesOf(userId: string) {
  const d = await rows<{ kind: string; subject_id: number | null }>(pool(), 'select kind, subject_id from attendance.duty where user_id = $1', [userId])
  return { gate: d.some((x) => x.kind === 'gate'), principal: d.some((x) => x.kind === 'principal'), hod: d.filter((x) => x.kind === 'hod').map((x) => x.subject_id!) }
}
export const currentActor = cache(async (): Promise<Actor | null> => {
  const h = await headers()
  if (!h.get('cookie')?.includes('attendance')) return null
  const session = await (await getAuth()).api.getSession({ headers: h })
  if (!session || session.user.banned) return null
  const { id, name, email, role } = session.user
  const staff = await one<{ must_change_password: boolean }>(pool(), 'select must_change_password from public.staff where user_id = $1', [id])
  return { id, name, email, role: (role ?? 'teacher') as Role, mustChangePassword: staff?.must_change_password ?? false, ...(await dutiesOf(id)) }
})
