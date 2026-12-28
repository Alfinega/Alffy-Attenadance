import { issueCards, replaceCard } from '@/app/actions'
import { ActionForm } from '@/components/form'
import { Page, int, type Search } from '@/components/ui'
import { className, headClasses, requireActor } from '@/lib/access'
import { pool } from '@/lib/db'
import { cardsFor } from '@/lib/services/setup'
import { dayOf } from '@/lib/time'

export default async function Cards({ searchParams }: { searchParams: Search }) {
  const actor = await requireActor('cards'), q = await searchParams, year = Number(dayOf().slice(0, 4)), classes = await headClasses(pool(), actor, year), c = classes.find((x) => x.id === int(q.class)) ?? classes[0]
  if (!c) return <Page title="Cards"><p className="empty">Add classes in the learner records system first.</p></Page>
  const list = await cardsFor(pool(), c.id, year), without = list.filter((l) => !l.code).length
  return (
    <Page title="Cards" lead="Each card holds a random code. It says nothing about the learner until this system reads it, and a lost card can be stopped.">
      <form className="toolbar" method="get"><label className="field"><span>Class</span><select name="class" defaultValue={c.id}>{classes.map((x) => <option key={x.id} value={x.id}>{className(x)}</option>)}</select></label><button className="quiet">Show</button></form>
      <div className="actions">{without > 0 && <ActionForm action={issueCards.bind(null, c.id)} submit={`Make ${without} missing ${without === 1 ? 'card' : 'cards'}`} />}{list.length > without && <a className="button quiet" href={`/cards/print?class=${c.id}`}>Print this class’s cards</a>}</div>
      <table className="ruled"><thead><tr><th>Learner</th><th>Card</th><th></th></tr></thead><tbody>{list.map((l) => <tr key={l.id}><td>{l.name}</td><td>{l.code ? 'Working' : <span className="none">None yet</span>}</td>
        <td>{l.code && <><a href={`/cards/print?class=${c.id}&learner=${l.id}`}>Print</a> <details><summary>Lost or damaged</summary><ActionForm action={replaceCard.bind(null, l.id)} submit="Stop it and make a new one" quiet className="inline"><input name="reason" placeholder="What happened" aria-label="What happened" maxLength={120} /></ActionForm></details></>}</td></tr>)}</tbody></table>
    </Page>
  )
}
