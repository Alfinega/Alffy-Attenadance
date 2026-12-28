'use client'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { GateItem } from '@/lib/schemas'
import type { GateSnapshot, Roster } from '@/lib/services/gate'
import { at, clockOf, dayOf } from '@/lib/time'
import { keep, kept, useDevice } from './device'
import { Scanner } from './scanner'
import { Bar, Refused } from './shell'
import { add } from './store'
import { call, SignedOut, type Net } from './sync'

type Person = Roster[number]
type Here = Record<number, [firstIn: number | null, lastOut: number | null]>
type Base = Omit<GateSnapshot, 'roster' | 'here'> & { roster: Roster; here: Here; offset: number }
type Said = { tone: 'good' | 'late' | 'warn' | 'bad'; title: string; line: string; undo?: { id: string; key: number; who: number; was: Here[number] | undefined } } | null
const REASONS = ['Unwell', 'Appointment', 'Family', 'School activity', 'Other']
const plain = (s: string) => s.toUpperCase().replace(/[\s-]/g, '')

export function Gate() {
  const [base, setBase] = useState<Base | null>(null), [denied, setDenied] = useState('')
  const [mode, setMode] = useState<'in' | 'out'>('in'), [typed, setTyped] = useState(''), [said, setSaid] = useState<Said>(null), [camera, setCamera] = useState(false)
  const [early, setEarly] = useState<{ who: Person; source: 'card' | 'search' } | null>(null), [list, setList] = useState(false), [recent, setRecent] = useState<string[]>([])
  const box = useRef<HTMLInputElement>(null), state = useRef<Base | null>(null)
  const change = useCallback((b: Base) => { state.current = b; setBase(b); return keep('gate', b) }, [])

  const refresh = useCallback(async (): Promise<Net> => {
    try {
      const old = state.current ?? (await kept<Base>('gate')), asked = Date.now()
      const s = await call<GateSnapshot & { error?: string }>(`/api/gate?have=${old?.rosterId ?? ''}`)
      if (s.error) { setDenied(s.error); return 'ok' }
      const here: Here = {}
      for (const [id, i, o] of s.here) here[id] = [i, o]
      // Marks made while this answer was on its way, or still waiting to be sent, are not in it yet.
      const now = state.current
      if (now?.day === s.day) for (const [id, h] of Object.entries(now.here)) { const n = Number(id); if (Math.max(h[0] ?? 0, h[1] ?? 0) > Math.max(here[n]?.[0] ?? 0, here[n]?.[1] ?? 0)) here[n] = h }
      // The tablet's own clock may be wrong, so its times are shifted to the server's.
      await change({ ...s, roster: s.roster ?? old!.roster, here, offset: s.now - (asked + Date.now()) / 2 })
      return 'ok'
    } catch (e) { return e instanceof SignedOut ? 'signed-out' : 'offline' }
  }, [change])
  const { queue, net, ready, broken, setBroken, look, sync } = useDevice('/gate', base?.me.id ?? null, refresh)
  useEffect(() => { void kept<Base>('gate').then((b) => { if (b && !state.current) { state.current = b; setBase(b) } }) }, [])
  useEffect(() => { if (!early && !camera) box.current?.focus() }, [early, camera, base === null])

  const byCode = useMemo(() => new Map(base?.roster.flatMap((s) => (s.code ? [[s.code, s] as const] : []))), [base?.roster])
  const time = () => Date.now() + (state.current?.offset ?? 0)
  const todays = (): Here => (state.current && state.current.day === dayOf(time()) ? state.current.here : {})

  async function record(who: Person, source: 'card' | 'search', why?: { reason: string; approved_by: string }) {
    const b = state.current!, now = time(), day = dayOf(now), here = todays(), was = here[who.id], id = crypto.randomUUID()
    const inside = was?.[0] != null && was[1] == null
    if (mode === 'in' && inside) return tell({ tone: 'warn', title: who.name, line: `Already signed in at ${clockOf(was![0])}` })
    if (mode === 'out' && was?.[1] != null) return tell({ tone: 'warn', title: who.name, line: `Already signed out at ${clockOf(was[1])}` })
    if (mode === 'out' && !why && now < at(day, b.rules.leave_from).getTime()) { setEarly({ who, source }); return }
    const item: GateItem = { type: 'mark', id, student_id: who.id, direction: mode, at: new Date(now).toISOString(), source, taken_by: b.me.id, reason: why?.reason, approved_by: why?.approved_by }
    let key: number
    // Nothing is confirmed on the screen until the device itself has stored it.
    try { key = await add({ kind: 'gate', owner: b.me.id, ownerName: b.me.name, body: item }); await change({ ...b, day, here: { ...here, [who.id]: mode === 'in' ? [was?.[0] ?? now, null] : [was?.[0] ?? null, now] } }) }
    catch { setBroken(true); return tell({ tone: 'bad', title: 'NOT saved', line: `Write ${who.name} on the paper sheet` }) }
    const late = mode === 'in' && !was && now > at(day, b.rules.late_after).getTime() + 59_999
    tell({ tone: late ? 'late' : 'good', title: who.name, line: `${who.cls}. ${mode === 'in' ? 'Signed in' : 'Signed out'} ${clockOf(now)}${late ? ', late' : ''}${mode === 'out' && was?.[0] == null ? '. No arrival was recorded today' : ''}`, undo: { id, key, who: who.id, was } })
    setRecent((r) => [`${clockOf(now)} ${mode === 'in' ? 'In' : 'Out'}: ${who.name}, ${who.cls}`, ...r].slice(0, 6))
    void look().then(() => sync())
  }
  function tell(s: NonNullable<Said>) { setSaid(s); beep(s.tone); setTyped(''); box.current?.focus() }
  async function undo() {
    const u = said?.undo, b = state.current
    if (!u || !b) return
    await add({ kind: 'gate', owner: b.me.id, ownerName: b.me.name, body: { type: 'undo', id: u.id, at: new Date(time()).toISOString(), taken_by: b.me.id } satisfies GateItem })
    const here = { ...todays() }
    if (u.was) here[u.who] = u.was; else delete here[u.who]
    await change({ ...b, here }); tell({ tone: 'warn', title: 'Undone', line: said!.title }); setRecent((r) => r.slice(1)); void look().then(() => sync())
  }
  function read(text: string, source: 'card' | 'search') {
    const code = plain(text), card = byCode.get(code)
    if (card) return void record(card, 'card')
    if (/^[0-9A-HJKMNP-TV-Z]{12}$/.test(code)) return tell({ tone: 'bad', title: 'Card not known', line: 'It may have been replaced. Search for the learner by name' })
    if (source === 'card') return tell({ tone: 'bad', title: 'Not a school card', line: 'Try again, or search for the learner by name' })
    if (found.length === 1) return void record(found[0]!, 'search')
    if (!found.length) tell({ tone: 'bad', title: 'Nobody found', line: text })
  }

  const words = typed.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const found = base && words.length && typed.trim().length > 1 ? base.roster.filter((s) => s.no?.toLowerCase() === typed.trim().toLowerCase() || words.every((w) => s.name.toLowerCase().split(' ').some((n) => n.startsWith(w)) || s.cls.toLowerCase().includes(w))) : []
  const here = base ? todays() : {}, still = base?.roster.filter((s) => !s.boarder && here[s.id]?.[0] != null && here[s.id]![1] == null) ?? [], day = base?.roster.filter((s) => !s.boarder).length ?? 0
  const arrived = base?.roster.filter((s) => !s.boarder && here[s.id]?.[0] != null).length ?? 0

  if (denied) return <main className="alone"><h1>Gate</h1><p>{denied}</p><a href="/">Back to attendance</a></main>
  return (
    <div className={`gate ${mode}`}>
      <Bar title="Attendance" name={base?.me.name ?? null} me={base?.me.id ?? null} {...{ net, queue, ready, broken }} next="/gate" />
      {!base ? <main className="alone"><h1>Gate</h1><p>{net === 'offline' ? 'This device has never opened the gate screen with a connection, so it has no learner list yet. Connect once, then it works without one.' : net === 'signed-out' ? 'Sign in to use the gate.' : 'Getting the learner list'}</p></main> : (
        <main>
          <div className="modes" role="group" aria-label="What are you recording?">
            <button aria-pressed={mode === 'in'} onClick={() => { setMode('in'); setSaid(null); setEarly(null) }}>Arriving</button>
            <button aria-pressed={mode === 'out'} onClick={() => { setMode('out'); setSaid(null); setEarly(null) }}>Leaving</button>
          </div>
          {early ? <Early who={early.who} from={base.rules.leave_from} approver={base.rules.early_leave_approver} onCancel={() => { setEarly(null); setTyped('') }} onSave={(w) => { const e = early; setEarly(null); void record(e.who, e.source, w) }} /> : <>
            <form className="scan" onSubmit={(e) => { e.preventDefault(); if (typed.trim()) read(typed, 'search') }}>
              <label className="field"><span>Scan a card, or type a name or admission number</span>
                <input ref={box} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoCapitalize="off" spellCheck={false} enterKeyHint="go" /></label>
              {!camera && <button type="button" className="quiet" onClick={() => setCamera(true)}>Use camera</button>}
            </form>
            {camera && <Scanner onCode={(t) => read(t, 'card')} onClose={() => setCamera(false)} />}
            {found.length > 0 && !byCode.has(plain(typed)) && <ul className="found">{found.slice(0, 8).map((s) => <li key={s.id}><button className="quiet" onClick={() => void record(s, 'search')}><b>{s.name}</b> {s.cls}{s.no && `, ${s.no}`}</button></li>)}{found.length > 8 && <li>{found.length - 8} more. Type more of the name</li>}</ul>}
            <div className={`verdict ${said?.tone ?? 'idle'}`} role="status" aria-live="assertive">{said ? <><p className="who">{said.title}</p><p>{said.line}</p>{said.undo && <button className="quiet" onClick={() => void undo()}>Undo</button>}</> : <p>{mode === 'in' ? 'Ready for arrivals' : 'Ready for departures'}</p>}</div>
          </>}
          <Refused queue={queue.filter((q) => q.kind === 'gate')} look={look} describe={(q) => { const b = q.body as Extract<GateItem, { type: 'mark' }>; return `${base.roster.find((s) => s.id === b.student_id)?.name ?? 'A record'}, ${b.direction === 'out' ? 'out' : 'in'} ${clockOf(b.at)}` }} />
          <section className="tally"><p><b>{arrived}</b> of {day} day scholars signed in. <button className="link" onClick={() => setList(!list)}>{list ? 'Hide' : 'Show'} the {still.length} still here</button></p>
            {list && <ul className="names">{still.map((s) => <li key={s.id}>{s.name}, {s.cls} <span>{clockOf(here[s.id]![0])}</span></li>)}</ul>}
            {recent.length > 0 && <ol className="recent">{recent.map((r, i) => <li key={`${r}${i}`}>{r}</li>)}</ol>}
          </section>
        </main>
      )}
    </div>
  )
}

function Early({ who, from, approver, onSave, onCancel }: { who: Person; from: string; approver: boolean; onSave: (w: { reason: string; approved_by: string }) => void; onCancel: () => void }) {
  return (
    <form className="early" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); onSave({ reason: String(f.get('reason')), approved_by: String(f.get('approved_by') ?? '').trim() }) }}>
      <h2>{who.name} is leaving before {from}</h2><p>{who.cls}</p>
      <fieldset className="choices"><legend>Why?</legend><div className="options">{REASONS.map((r) => <label key={r}><input type="radio" name="reason" value={r} required /> {r}</label>)}</div></fieldset>
      <label className="field"><span>Who allowed it?{!approver && ' (if known)'}</span><input name="approved_by" required={approver} maxLength={80} autoComplete="off" /></label>
      <div className="actions"><button>Sign out</button><button type="button" className="quiet" onClick={onCancel}>Cancel</button></div>
    </form>
  )
}

let audio: AudioContext | undefined
/** A sound for each result, so the person at the gate can keep their eyes on the learners. */
function beep(tone: NonNullable<Said>['tone']) {
  try {
    audio ??= new AudioContext()
    const notes = { good: [880], late: [660, 660], warn: [440], bad: [220, 180, 220] }[tone]
    notes.forEach((hz, i) => { const o = audio!.createOscillator(), g = audio!.createGain(), t = audio!.currentTime + i * 0.16; o.frequency.value = hz; g.gain.value = 0.15; o.connect(g).connect(audio!.destination); o.start(t); o.stop(t + 0.12) })
    if (tone === 'bad') navigator.vibrate?.(200)
  } catch { /* no sound on this device */ }
}
