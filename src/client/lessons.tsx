'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { GateItem, Mark, RegisterInput } from '@/lib/schemas'
import type { LessonInfo, LessonKey, LessonsSnapshot } from '@/lib/services/lessons'
import { at, clockOf, dayOf, showDay } from '@/lib/time'
import { keep, kept, useDevice } from './device'
import { Bar, Refused } from './shell'
import { add, forget, remove, type Queued } from './store'
import { call, SignedOut, type Net } from './sync'

type Base = LessonsSnapshot & { offset: number }
const keyOf = (l: LessonKey) => `${l.day}/${l.period_id}/${l.class_id}/${l.subject_id}`
const bodyOf = (q: Queued) => q.body as RegisterInput
type View = { kind: 'list' } | { kind: 'register'; lesson: LessonInfo } | { kind: 'roll'; class_id: number }

export function Lessons() {
  const [base, setBase] = useState<Base | null>(null), [problem, setProblem] = useState(''), [view, setView] = useState<View>({ kind: 'list' }), [said, setSaid] = useState('')
  const state = useRef<Base | null>(null), want = useRef(''), opened = useRef(false)

  const refresh = useCallback(async (): Promise<Net> => {
    try {
      if (!want.current) want.current = location.search || '?'
      const asked = Date.now(), s = await call<LessonsSnapshot & { error?: string }>(`/api/lessons${want.current === '?' ? '' : want.current}`)
      if (s.error) { setProblem(s.error); return 'ok' }
      const b = { ...s, offset: s.now - (asked + Date.now()) / 2 }
      state.current = b; setBase(b)
      if (s.day === s.today) await keep('lessons', b) // only today's lists stay on the phone
      return 'ok'
    } catch (e) { return e instanceof SignedOut ? 'signed-out' : 'offline' }
  }, [])
  const { queue, net, ready, broken, setBroken, look, sync } = useDevice('/lessons', base?.me.id ?? null, refresh)
  useEffect(() => { void kept<Base>('lessons').then((b) => { if (b && !state.current && !location.search) { if (b.day === dayOf()) { state.current = b; setBase(b) } else void forget('lessons') } }) }, [])
  // A link from the registers page opens one lesson directly.
  useEffect(() => {
    if (!base || opened.current) return
    const q = new URLSearchParams(location.search), l = base.lessons.find((x) => String(x.period_id) === q.get('period') && String(x.class_id) === q.get('class') && String(x.subject_id) === q.get('subject'))
    opened.current = true
    if (l) setView({ kind: 'register', lesson: l })
  }, [base])

  const time = () => Date.now() + (state.current?.offset ?? 0), registers = queue.filter((q) => q.kind === 'register')
  const waitingFor = (l: LessonKey) => registers.filter((q) => !q.error && keyOf(bodyOf(q)) === keyOf(l)).at(-1)
  async function store(kind: 'register' | 'gate', body: RegisterInput | GateItem, done: string) {
    const b = state.current!
    try { await add({ kind, owner: b.me.id, ownerName: b.me.name, body }) } catch { setBroken(true); return false }
    setSaid(done); setView({ kind: 'list' }); scrollTo(0, 0); await look(); void sync(); return true
  }
  const describe = (q: Queued) => { if (q.kind === 'gate') return 'Roll call'; const r = bodyOf(q), l = base?.lessons.find((x) => keyOf(x) === keyOf(r)); return `${l ? `${l.cls} ${l.subject}, ${l.period}` : 'A register'}, ${showDay(r.day)}` }

  return (
    <div className="lessons">
      <Bar title="Attendance" name={base?.me.name ?? null} me={base?.me.id ?? null} {...{ net, queue, ready, broken }} next="/lessons" />
      <main>
        {problem && <p className="alarm">{problem}</p>}
        {!base ? <><h1>Lessons</h1><p>{net === 'offline' ? 'Today’s class lists aren’t on this phone yet. Open this page once with a connection, then it works without one for the day.' : net === 'signed-out' ? 'Sign in to see your lessons.' : 'Getting your lessons'}</p></>
          : view.kind === 'register' ? <Register key={keyOf(view.lesson)} base={base} lesson={base.lessons.find((l) => keyOf(l) === keyOf(view.lesson)) ?? view.lesson} pending={waitingFor(view.lesson)} time={time} onBack={() => setView({ kind: 'list' })} onSave={(r) => store('register', r, r.state === 'taken' ? 'Register saved on this phone' : 'Saved: not taught')} />
          : view.kind === 'roll' ? <Roll base={base} class_id={view.class_id} time={time} onBack={() => setView({ kind: 'list' })} onSave={(r) => store('gate', r, 'Roll call saved on this phone')} />
          : <>
            <h1>{base.day === base.today ? 'Today’s lessons' : `Lessons, ${showDay(base.day)}`}</h1>
            {said && <p className="ok" role="status">{said}</p>}
            <Refused queue={queue.filter((q) => q.kind === 'register' || (q.body as { type?: string }).type === 'roll')} look={look} describe={describe} extra={(q) => q.clash && <button onClick={async () => {
              // The teacher has now seen the other register, and says theirs should replace it.
              await add({ kind: 'register', owner: q.owner, ownerName: q.ownerName, body: { ...bodyOf(q), id: crypto.randomUUID(), seen: q.clash!.id, reason: bodyOf(q).reason ?? `Replaces the register ${q.clash!.by} saved` } }); await remove(q.key); await look(); void sync()
            }}>Use mine instead</button>} />
            {base.rolls.map((r) => { const kind = base.boarders === 'roll_call' ? 'boarders' : 'the class', w = queue.some((q) => q.kind === 'gate' && !q.error && (q.body as { class_id?: number }).class_id === r.class_id)
              return base.day === base.today && <button key={r.class_id} className="lesson" onClick={() => { setSaid(''); setView({ kind: 'roll', class_id: r.class_id }) }}><b>Morning roll call, {kind}</b><span>{r.cls}</span><em className={r.taken || w ? 'done' : 'todo'}>{w ? 'Waiting to send' : r.taken ? `Called at ${r.taken}` : 'Not called'}</em></button> })}
            {base.lessons.length === 0 && <p className="empty">You have no timetabled lessons on this day.</p>}
            {base.lessons.map((l) => { const w = waitingFor(l), coming = at(l.day, l.starts).getTime() > time() + 15 * 60_000
              return <button key={keyOf(l)} className="lesson" disabled={coming} onClick={() => { setSaid(''); setView({ kind: 'register', lesson: l }) }}>
                <b>{l.cls} {l.subject}</b><span>{l.period}, {l.starts} to {l.ends}{l.cover && ', cover'}</span>
                <em className={w || l.saved ? 'done' : coming ? '' : 'todo'}>{w ? 'Waiting to send' : l.saved ? (l.saved.state === 'taken' ? `Taken at ${clockOf(l.saved.at)}` : 'Not taught') : coming ? 'Later today' : 'No register yet'}</em></button> })}
            {base.extra.length > 0 && base.periods.length > 0 && <details><summary>A lesson that isn’t in this list</summary>
              <form className="stack" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget), x = base.extra[Number(f.get('what'))]!, p = base.periods.find((y) => y.id === Number(f.get('period')))!
                const key = { day: base.day, period_id: p.id, class_id: x.class_id, subject_id: x.subject_id }
                setView({ kind: 'register', lesson: base.lessons.find((l) => keyOf(l) === keyOf(key)) ?? { ...key, period: p.name, starts: p.starts, ends: p.ends, cls: x.cls, subject: x.subject, cover: false, planned: false, saved: null } }) }}>
                <label className="field"><span>Class and subject</span><select name="what">{base.extra.map((x, i) => <option key={i} value={i}>{x.cls} {x.subject}</option>)}</select></label>
                <label className="field"><span>Period</span><select name="period">{base.periods.map((p) => <option key={p.id} value={p.id}>{p.name}, {p.starts}</option>)}</select></label><button>Open register</button></form></details>}
            <p className="pick"><a href="/registers">Earlier days</a></p>
          </>}
      </main>
    </div>
  )
}

const NAMES: Record<Mark, string> = { present: 'Here', late: 'Late', absent: 'Away' }
function Marks({ people, value, set, hint }: { people: { id: number; name: string }[]; value: Record<number, Mark>; set: (v: Record<number, Mark>) => void; hint: (id: number) => string }) {
  return <ul className="marks">{people.map((p, i) => (
    <li key={p.id} className={value[p.id] ?? 'none'}><p><span className="n">{i + 1}</span> {p.name}{hint(p.id) && <small>{hint(p.id)}</small>}</p>
      <div role="group" aria-label={p.name}>{(Object.keys(NAMES) as Mark[]).map((m) => <button key={m} type="button" className={m} aria-pressed={value[p.id] === m} onClick={() => set({ ...value, [p.id]: m })}>{NAMES[m]}</button>)}</div></li>))}</ul>
}
/** What was ticked so far is kept on the phone, so a call or a flat battery doesn't lose it. */
function useDraft(key: string, start: Record<number, Mark>) {
  const [value, setValue] = useState(start)
  useEffect(() => { if (!Object.keys(start).length) void kept<Record<number, Mark>>(`draft:${key}`).then((d) => d && setValue(d)) }, [key]) // eslint-disable-line
  return [value, (v: Record<number, Mark>) => { setValue(v); void keep(`draft:${key}`, v).catch(() => null) }, () => forget(`draft:${key}`).catch(() => null)] as const
}
const tally = (v: Record<number, Mark>, m: Mark) => Object.values(v).filter((x) => x === m).length

function Register({ base, lesson, pending, time, onBack, onSave }: { base: Base; lesson: LessonInfo; pending?: Queued; time: () => number; onBack: () => void; onSave: (r: RegisterInput) => Promise<boolean> }) {
  const before = pending ? { id: bodyOf(pending).id, state: bodyOf(pending).state, marks: bodyOf(pending).marks.map((m) => [m.student_id, m.status] as [number, Mark]), text: 'Saved on this phone, waiting to send.' }
    : lesson.saved ? { ...lesson.saved, text: `${lesson.saved.state === 'taken' ? 'Taken' : 'Marked as not taught'} by ${lesson.saved.by} at ${clockOf(lesson.saved.at)}.` } : null
  // What was on the screen when this opened. A colleague's later save must not slip in unseen.
  const [start] = useState(before), choice = base.takes[`${lesson.class_id}/${lesson.subject_id}`]
  const people = (base.lists[lesson.class_id] ?? []).filter((p) => !choice || choice.includes(p.id) || start?.marks.some(([id]) => id === p.id))
  const [value, set, clear] = useDraft(keyOf(lesson), Object.fromEntries(start?.marks ?? [])), [reason, setReason] = useState(''), [error, setError] = useState(''), [skip, setSkip] = useState(false), [busy, setBusy] = useState(false)
  const left = people.filter((p) => !value[p.id]).length
  const save = async (state: 'taken' | 'not_taught') => {
    if (state === 'taken' && left) return setError(`${left} ${left === 1 ? 'learner isn’t' : 'learners aren’t'} marked yet.`)
    if ((start || state === 'not_taught') && reason.trim().length < 3) return setError(state === 'not_taught' ? 'Say why it wasn’t taught.' : 'Say why you’re changing it.')
    setBusy(true)
    const done = await onSave({ id: crypto.randomUUID(), day: lesson.day, period_id: lesson.period_id, class_id: lesson.class_id, subject_id: lesson.subject_id, state, reason: reason.trim() || null, seen: start?.id ?? null, at: new Date(time()).toISOString(), device: '', taken_by: base.me.id,
      marks: state === 'taken' ? people.map((p) => ({ student_id: p.id, status: value[p.id]! })) : [] })
    if (done) await clear(); else { setBusy(false); setError('NOT saved. This phone can’t keep it. Use the paper sheet.') }
  }
  return (
    <>
      <button className="link" onClick={onBack}>Back to lessons</button>
      <h1>{lesson.cls} {lesson.subject}</h1><p className="lead">{showDay(lesson.day)}, {lesson.period}, {lesson.starts} to {lesson.ends}. {start?.text}</p>
      {people.length === 0 && <p className="empty">Nobody is in this class yet. Learners come from the biodata system.</p>}
      <Marks people={people} value={value} set={(v) => { set(v); setError('') }} hint={(id) => base.gate[id] ?? ''} />
      <div className="savebar">
        <p>{tally(value, 'present')} here, {tally(value, 'late')} late, {tally(value, 'absent')} away{left > 0 && <>, <b>{left} not marked</b></>}</p>
        {(start || skip) && <label className="field"><span>{skip ? 'Why wasn’t it taught?' : 'Why are you changing it?'}</span><input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} /></label>}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions">
          {skip ? <><button disabled={busy} onClick={() => void save('not_taught')}>Save as not taught</button><button className="quiet" onClick={() => { setSkip(false); setError('') }}>Cancel</button></> : <>
            {left > 0 && people.length > 0 && <button className="quiet" onClick={() => { set({ ...Object.fromEntries(people.map((p) => [p.id, 'present' as Mark])), ...value }); setError('') }}>Mark the rest as here</button>}
            <button disabled={busy || !people.length} onClick={() => void save('taken')}>{start ? 'Save changes' : 'Save register'}</button><button className="quiet" onClick={() => { setSkip(true); setError('') }}>Not taught</button></>}
        </div>
      </div>
    </>
  )
}

function Roll({ base, class_id, time, onBack, onSave }: { base: Base; class_id: number; time: () => number; onBack: () => void; onSave: (r: GateItem) => Promise<boolean> }) {
  const [scope, setScope] = useState<'boarders' | 'all'>(base.boarders === 'roll_call' ? 'boarders' : 'all'), [value, set, clear] = useDraft(`${base.day}/roll/${class_id}/${scope}`, {}), [error, setError] = useState('')
  const roll = base.rolls.find((r) => r.class_id === class_id)!, people = (base.lists[class_id] ?? []).filter((p) => scope === 'all' || p.boarder), left = people.filter((p) => !value[p.id]).length
  return (
    <>
      <button className="link" onClick={onBack}>Back to lessons</button>
      <h1>Morning roll call</h1><p className="lead">{roll.cls}, {showDay(base.day)}. Anyone marked away counts as absent unless they sign in later.</p>
      <label className="check"><input type="checkbox" checked={scope === 'all'} onChange={(e) => { setScope(e.target.checked ? 'all' : 'boarders'); set({}) }} /> Call the whole class, because the gate can’t be used today</label>
      {people.length === 0 && <p className="empty">Nobody in this class is recorded as a boarder.</p>}
      <Marks people={people} value={value} set={(v) => { set(v); setError('') }} hint={(id) => base.gate[id] ?? ''} />
      <div className="savebar"><p>{tally(value, 'present')} here, {tally(value, 'late')} late, {tally(value, 'absent')} away{left > 0 && <>, <b>{left} not marked</b></>}</p>{error && <p className="error" role="alert">{error}</p>}
        <div className="actions">{left > 0 && <button className="quiet" onClick={() => { set({ ...Object.fromEntries(people.map((p) => [p.id, 'present' as Mark])), ...value }); setError('') }}>Mark the rest as here</button>}
          <button disabled={!people.length} onClick={async () => { if (left) return setError(`${left} not marked yet.`)
            const ok = await onSave({ type: 'roll', id: crypto.randomUUID(), class_id, scope, at: new Date(time()).toISOString(), taken_by: base.me.id, marks: people.filter((p) => value[p.id] !== 'absent').map((p) => ({ id: crypto.randomUUID(), student_id: p.id, late: value[p.id] === 'late' })) })
            if (ok) await clear(); else setError('NOT saved. This phone can’t keep it. Use the paper sheet.') }}>Save roll call</button></div></div>
    </>
  )
}
