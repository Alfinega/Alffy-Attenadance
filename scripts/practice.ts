import pg from 'pg'
import { databaseUrl } from '../src/lib/env'
import { migrate } from './migrate'
import { addSample, installBiodata, PEOPLE } from './sample'

// Fills an EMPTY database with invented people. It stops if there is a single learner in it.
const url = databaseUrl('owner')
await installBiodata(url)
await migrate(url)
const db = new pg.Client({ connectionString: url })
await db.connect()
if ((await db.query('select 1 from public.students limit 1')).rowCount) { console.error('This database already has learners. Practice needs an empty one.'); process.exit(1) }
const { password } = await addSample(db, { perClass: 16, levels: ['S1', 'S2'], streams: ['East', 'West'], history: 20 })
await db.end()
console.log(`64 invented learners are ready. Everyone below has this practice password: ${password}\n`)
for (const [id, name] of PEOPLE) console.log(`  ${`${id}@example.test`.padEnd(28)} ${name}`)
