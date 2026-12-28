import { Lessons } from '@/client/lessons'
import { requireActor } from '@/lib/access'
export const metadata = { title: 'Lessons' }
export default async function Page() { await requireActor(); return <Lessons /> }
