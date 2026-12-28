export const isPracticeCopy = process.env.PRACTICE_COPY === '1'

export function databaseUrl(kind: 'app' | 'owner' = 'app') {
  const name = kind === 'owner' ? 'DATABASE_ADMIN_URL' : 'DATABASE_URL', url = process.env[name]
  if (!url?.startsWith('postgres')) throw new Error(`${name} must be a PostgreSQL connection string`)
  return url
}
export function siteUrl() {
  if (process.env.APP_URL) return process.env.APP_URL
  const host = process.env.VERCEL_ENV === 'production' ? process.env.VERCEL_PROJECT_PRODUCTION_URL : process.env.VERCEL_BRANCH_URL || process.env.VERCEL_URL
  return host ? `https://${host}` : 'http://localhost:3000'
}
