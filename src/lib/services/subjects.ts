import { rows, type Db } from '../db'
export const listSubjects = (db: Db) => rows<{ id: number; name: string }>(db, 'select id, name from public.subjects where active order by sort_order, name')
export const listSubjectIds = async (db: Db) => (await rows<{ id: number }>(db, 'select id from public.subjects')).map((s) => s.id)
