import { Gate } from '@/client/gate'
import { requireActor } from '@/lib/access'
export const metadata = { title: 'Gate' }
// The page itself holds nobody's details, so the device can keep it. The learner list comes separately.
export default async function Page() { await requireActor('gate'); return <Gate /> }
