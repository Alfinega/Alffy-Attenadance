export const TZ = 'Africa/Kampala'
const parts = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' })
/** The calendar day in Kampala. */
export const dayOf = (d: Date | number = Date.now()) => parts.format(d)
const clock = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false })
export const clockOf = (d: Date | number | string | null | undefined) => (d ? clock.format(new Date(d)) : '')
/** A day and a time of day in Kampala, as an instant. Uganda has no summer time. */
export const at = (day: string, time: string) => new Date(`${day}T${time.slice(0, 5)}:00+03:00`)
export const addDays = (day: string, n: number) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
export const weekdayOf = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay() || 7
export const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v)
const long = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
export const showDay = (day: string) => long.format(new Date(`${day}T12:00:00Z`))
export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
