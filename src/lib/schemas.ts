import { z } from 'zod'
import { isDay } from './time'

const id = z.coerce.number().int().positive().max(2 ** 31 - 1)
const num = z.number().int().positive().max(2 ** 31 - 1) // what a device sends: a number, never text
const text = (max: number) => z.string().trim().max(max, `Keep this under ${max} characters`).nullish().transform((v) => v || null)
export const daySchema = z.string().refine(isDay, 'Choose a real date')
export const timeSchema = z.string().trim().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Enter a time such as 07:45')
const when = z.iso.datetime({ offset: true })

// What the gate and the roll call send. Ids are made on the device.
const person = z.string().min(1).max(100)
export const gateItem = z.discriminatedUnion('type', [
  z.object({ type: z.literal('mark'), id: z.uuid(), student_id: num, direction: z.enum(['in', 'out']), at: when, source: z.enum(['card', 'search']), reason: text(120), approved_by: text(80), taken_by: person }),
  z.object({ type: z.literal('undo'), id: z.uuid(), at: when, taken_by: person }),
  z.object({ type: z.literal('roll'), id: z.uuid(), class_id: num, scope: z.enum(['boarders', 'all']), at: when, taken_by: person,
    marks: z.array(z.object({ id: z.uuid(), student_id: num, late: z.boolean() })).max(400) }),
])
export type GateItem = z.input<typeof gateItem>
export const gateBatch = z.object({ device: z.string().max(60), items: z.array(z.unknown()).min(1).max(200) })

export const MARKS = ['present', 'late', 'absent'] as const
export type Mark = (typeof MARKS)[number]
export const registerSchema = z.object({
  id: z.uuid(), day: daySchema, period_id: num, class_id: num, subject_id: num, state: z.enum(['taken', 'not_taught']), reason: text(200),
  seen: z.uuid().nullable(), at: when, device: z.string().max(60), taken_by: person,
  marks: z.array(z.object({ student_id: num, status: z.enum(MARKS) })).max(400),
}).refine((r) => r.state === 'taken' || r.reason, 'Say why the lesson wasn’t taught')
  .refine((r) => (r.state === 'taken') === r.marks.length > 0, 'Mark at least one learner')
export type RegisterInput = z.input<typeof registerSchema>

const optionalTime = z.string().trim().transform((v) => v || null).pipe(timeSchema.nullable())
export const correctionSchema = z.object({
  student_id: id, day: daySchema, status: z.enum(['present', 'late', 'absent']), arrived: optionalTime, left: optionalTime,
  left_unknown: z.string().optional().transform(Boolean), reason: z.string().trim().min(3, 'Say why you’re correcting this day').max(300),
}).refine((c) => c.status !== 'absent' || (!c.arrived && !c.left && !c.left_unknown), 'An absent learner has no arrival or leaving time')
  .refine((c) => !c.left || !c.left_unknown, 'Enter a leaving time or tick “not known”, not both')
  .refine((c) => !c.left || !c.arrived || c.left > c.arrived, 'The leaving time must be after the arrival time')

export const EXCUSES = { sick: 'Unwell', family: 'Family', school_activity: 'School activity', permission: 'Given permission', other: 'Other' } as const
export const excuseSchema = z.object({ student_id: id, from_day: daySchema, to_day: daySchema, kind: z.enum(Object.keys(EXCUSES) as (keyof typeof EXCUSES)[]), note: text(200) })
  .refine((e) => e.to_day >= e.from_day, 'The last day must be on or after the first')
  .refine((e) => Date.parse(e.to_day) - Date.parse(e.from_day) <= 120 * 864e5, 'Keep one reason to 120 days or fewer')

export const OUTCOMES = { explained: 'Explained', no_reason: 'No good reason', mistake: 'Register mistake' } as const
export const followUpSchema = z.object({
  kind: z.enum(['missed_lesson', 'not_at_gate']), student_id: id, day: daySchema, period_id: z.coerce.number().int().min(0),
  outcome: z.enum(Object.keys(OUTCOMES) as (keyof typeof OUTCOMES)[]), note: text(200),
})

export const periodSchema = z.object({ name: z.string().trim().min(1, 'Name the period').max(40), starts_at: timeSchema, ends_at: timeSchema })
  .refine((p) => p.ends_at > p.starts_at, 'The period must end after it starts')
export const termSchema = z.object({ academic_year: z.coerce.number().int().min(2000).max(2100), term: z.coerce.number().int().min(1).max(3), starts_on: daySchema, ends_on: daySchema })
  .refine((t) => t.ends_on > t.starts_on, 'The term must end after it starts')
export const closedSchema = z.object({ day: daySchema, level: z.string().regex(/^(S[1-6])?$/), reason: z.string().trim().min(2, 'Say why').max(80) })
export const dutySchema = z.object({ user_id: person, kind: z.enum(['gate', 'principal', 'hod']), subject_id: z.string().transform((v) => (v ? Number(v) : null)) })
  .refine((d) => (d.kind === 'hod') === (d.subject_id !== null), 'A head of department needs a subject, and only they do')
export const coverSchema = z.object({ day: daySchema, period_id: id, class_id: id, subject_id: id, user_id: z.string().max(100) })
export const passwordSchema = z.string().min(12, 'Use at least 12 characters').max(128)
export const idSchema = id
export const firstMessage = (e: z.ZodError) => e.issues[0]?.message ?? 'Check the form and try again'
