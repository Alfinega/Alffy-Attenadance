import { notFound } from 'next/navigation'
import QRCode from 'qrcode'
import { PrintButton } from '@/components/form'
import { Page, int, type Search } from '@/components/ui'
import { className, headClasses, requireActor } from '@/lib/access'
import { pool } from '@/lib/db'
import { cardsFor } from '@/lib/services/setup'
import { getSettings } from '@/lib/settings'
import { dayOf } from '@/lib/time'

export default async function PrintCards({ searchParams }: { searchParams: Search }) {
  const actor = await requireActor('cards'), q = await searchParams, year = Number(dayOf().slice(0, 4)), c = (await headClasses(pool(), actor, year)).find((x) => x.id === int(q.class)), { school, rules } = await getSettings()
  if (!c) notFound()
  const only = int(q.learner), list = (await cardsFor(pool(), c.id, year)).filter((l) => l.code && (!only || l.id === only))
  const cards = await Promise.all(list.map(async (l) => ({ ...l, svg: await QRCode.toString(l.code!, { type: 'svg', errorCorrectionLevel: 'M', margin: 1 }) })))
  return (
    <Page title={`${className(c)} cards`} back={[`/cards?class=${c.id}`, 'cards']} actions={<PrintButton>Print</PrintButton>}>
      <p className="screen">{cards.length} cards, the size of a bank card, eight to an A4 page. Print at 100%, not “fit to page”.</p>
      <div className="cards">{cards.map((l) => <div className="idcard" key={l.id}><div><p className="school-name">{school.name}</p>{rules.card_shows === 'name' && <p className="learner-name">{l.name}</p>}<p className="code">{l.code!.match(/.{4}/g)!.join('-')}</p><p className="lost">If found, please return this card to the school.</p></div><div dangerouslySetInnerHTML={{ __html: l.svg }} /></div>)}</div>
    </Page>
  )
}
