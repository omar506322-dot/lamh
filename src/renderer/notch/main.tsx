import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Check, Keyboard, LoaderCircle, Mic, MicOff, Play, RotateCcw, SendHorizontal, Settings2, X } from 'lucide-react'
import '@fontsource/ibm-plex-sans-arabic/400.css'
import '@fontsource/ibm-plex-sans-arabic/600.css'
import '@fontsource-variable/inter/index.css'
import '../styles.css'
import './notch.css'
import type { ApprovalRequest, AssistantState, RuntimeGroup, Task, TaskStep } from '@shared/contracts'
import { act, api, connect, set, useStore, useT, warn, type UiState } from '../store'
import { NotchShape } from './shape'
import { withIntent, type Understood } from './understood'

type Mode = 'rest' | 'ready' | 'preparing' | 'notice' | 'update' | 'hearing' | 'working' | 'speaking' | 'asking' | 'open'
const WIDTH: Record<Mode, number> = { rest: 132, ready: 230, preparing: 400, notice: 480, update: 440, hearing: 520, working: 400, speaking: 520, asking: 540, open: 560 }
const TINT: Record<AssistantState, string> = { idle: '#35506f', listening: '#dcebff', analyzing: '#4d8dff', thinking: '#4d8dff', executing: '#4d8dff', speaking: '#4d8dff', awaiting_approval: '#f2c14e', stopped: '#f4503a', error: '#f4503a' }

function Notch() {
  const t = useT()
  const lang = useStore((s) => s.settings.uiLanguage)
  const state = useStore((s) => s.state)
  const session = useStore((s) => s.session)
  const partial = useStore((s) => s.partial)
  const approval = useStore((s) => s.approvals[0])
  const task = useStore((s) => s.tasks.find((x) => x.status === 'active'))
  const paused = useStore((s) => s.tasks.find((x) => x.status === 'paused'))
  const offline = useStore((s) => s.offline)
  const install = useStore((s) => s.install)
  const notice = useStore((s) => s.notice)
  const noticeAt = useStore((s) => s.noticeAt)
  const reply = useStore((s) => s.messages.findLast((m) => m.who === 'assistant'))
  const update = useStore((s) => s.update)
  const updatedTo = useStore((s) => s.updatedTo)
  const [later, setLater] = useState<string>()
  const [hover, setHover] = useState(false)
  const [typing, setTyping] = useState(false)
  const [cards, setCards] = useState<Understood[]>([])
  const canvas = useRef<HTMLCanvasElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const shape = useRef<NotchShape>(null)

  const running = task?.steps.find((s) => s.status === 'running')
  // Replies are silent unless the user turned the voice on, so they stay long enough to be read; so do finished steps.
  const lastTask = useStore((s) => s.tasks.reduce<Task | undefined>((a, x) => (!a || x.updatedAt > a.updatedAt ? x : a), undefined))
  const reading = useFresh(reply && `${reply.id}:${reply.text}`, reply ? Math.min(9000, 1800 + reply.text.length * 55) : 0)
  const showing = useFresh(lastTask && `${lastTask.id}:${lastTask.updatedAt}`, 2200)
  const warned = useFresh(notice ? String(noticeAt) : undefined, 9000)
  const offered = useFresh(update.phase === 'ready' ? update.version : undefined, 20_000, true) && later !== update.version
  const welcomed = useFresh(updatedTo ?? undefined, 9000, true)
  const shown = task ?? (showing ? lastTask : undefined)
  /** The request that has just been answered: the notch shows at once that the click arrived. */
  const [answered, setAnswered] = useState<string>()
  const taken = approval !== undefined && answered === approval.id
  const mode: Mode = taken ? 'working' : approval ? 'asking' : hover || typing ? 'open' : notice && warned ? 'notice' : partial ? 'hearing' : running || state === 'executing' || state === 'thinking' ? 'working' : reply && (state === 'speaking' || reading) ? 'speaking' : task ? 'working' : showing && lastTask?.steps.length ? 'working' : offered || welcomed ? 'update' : session.starting ? 'preparing' : session.active ? 'ready' : 'rest'

  useEffect(() => {
    document.documentElement.lang = lang
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr'
  }, [lang])

  // A layout effect, declared before the one that fits the shape: the first state may already be an approval.
  useLayoutEffect(() => {
    const s = (shape.current = new NotchShape(canvas.current!, body.current!, { width: WIDTH.rest, height: 30, radius: 14 }))
    const offLevel = api.on('level', (l) => s.voice(l))
    let timer: ReturnType<typeof setTimeout> | undefined
    const offTouch = api.notch.onTouch((on) => {
      clearTimeout(timer)
      timer = setTimeout(() => setHover(on), on ? 110 : 260)
    })
    return () => {
      offLevel()
      offTouch()
      clearTimeout(timer)
      s.dispose()
    }
  }, [])

  useEffect(() => {
    let utterance = ''
    const begin = (id: string) => {
      if (id === utterance) return
      utterance = id
      setCards([])
    }
    const offIntent = api.on('intent', (i) => {
      begin(i.utteranceId)
      setCards((c) => withIntent(c, i, lang))
    })
    // The cards of the last sentence say nothing about this one.
    const offVoice = api.on('voice', (e) => { if (e.type === 'partial' || e.type === 'final') begin(e.utteranceId) })
    return () => { offIntent(); offVoice() }
  }, [lang])

  useEffect(() => shape.current?.tint(TINT[state]), [state])

  // The content decides the height; the spring takes the body there.
  useLayoutEffect(() => {
    const el = content.current!
    const fit = () => {
      const size = { width: WIDTH[mode], height: Math.max(30, el.offsetHeight) }
      shape.current?.to({ ...size, radius: mode === 'rest' || mode === 'ready' ? 14 : 24 })
      api.notch.size(size)
    }
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    fit()
    return () => ro.disconnect()
  }, [mode])

  // That it listens goes without saying; only what it does is worth a word.
  const word = state === 'listening' || state === 'idle' ? '' : t.states[state]

  const answer = async (id: string, yes: boolean) => {
    setAnswered(id)
    const late = new Promise<'again'>((done) => setTimeout(() => done('again'), 4000))
    const got = await act(Promise.race([api.approve(id, yes), late]))
    if (got === 'taken') return
    setAnswered(undefined)
    if (got) warn(got === 'over' ? t.answerOver : t.answerAgain)
  }
  const setKeyboard = (on: boolean) => {
    setTyping(on)
    api.notch.focus(on)
  }

  return (
    <>
      <canvas ref={canvas} aria-hidden />
      <div ref={body} className="body" data-state={state}>
        <div ref={content} key={mode} className={`content ${mode}`} style={{ width: WIDTH[mode] }}>
          {(mode === 'rest' || mode === 'ready') && <Head label={mode === 'ready' ? (offline ? t.offline : session.muted ? t.muted : word) : ''} />}
          {mode === 'preparing' && <Preparing install={install} />}
          {mode === 'notice' && <p className="reply" role="alert" dir="auto">{notice}</p>}
          {mode === 'update' && (offered ? <Update onLater={() => setLater(update.version)} /> : <p className="reply">{t.updated} <bdi>{updatedTo}</bdi></p>)}
          {mode === 'hearing' && <><p className="said" dir="auto" aria-live="polite">{partial}</p><Cards cards={cards} />{running && <Steps steps={[running]} />}</>}
          {mode === 'working' && <div className="work">{taken ? <p role="status"><Check />{t.answerTaken}<LoaderCircle className="turn" /></p> : shown?.steps.length ? <Steps steps={shown.steps.slice(-4)} /> : <p><LoaderCircle className="turn" />{t.states[state]}</p>}</div>}
          {mode === 'speaking' && <p className="reply" dir="auto">{reply!.text}</p>}
          {mode === 'asking' && (
            <>
              <small>{t.approvalTitle}</small>
              <h2 dir="auto">{approval!.summary}</h2>
              <Details a={approval!} />
              {approval!.byVoice && <small className="left">{t.sayYes}</small>}
              {notice && warned && <p className="again" role="alert" dir="auto">{notice}</p>}
              <div className="buttons">
                <button className="yes" onClick={() => void answer(approval!.id, true)}>{t.approve}</button>
                <button onClick={() => void answer(approval!.id, false)}>{t.reject}</button>
              </div>
            </>
          )}
          {mode === 'open' && (
            <>
              <Head label={offline ? t.offline : word} />
              {partial ? <p className="said" dir="auto">{partial}</p> : reply ? <p className="reply" dir="auto">{reply.text}</p> : notice ? <p className="reply" dir="auto">{notice}</p> : session.starting ? null : <p className="reply">{session.active ? t.hearing : t.asleep}</p>}
              {(session.starting || fetching(install, 'speech') || fetching(install, 'brain')) && <Preparing install={install} />}
              <Cards cards={cards} />
              {shown && <Steps steps={shown.steps.slice(-4)} />}
              {update.phase === 'ready' && <Update />}
              {typing && <Type onDone={() => setKeyboard(false)} />}
              <div className="buttons">
                {session.active ? (
                  <button className="icon" onClick={() => act(api.setMuted(!session.muted))} aria-label={session.muted ? t.unmute : t.mute} title={session.muted ? t.unmute : t.mute}>{session.muted ? <MicOff /> : <Mic />}</button>
                ) : !session.starting && (
                  <button className="yes" onClick={() => (set({ notice: null }), act(api.session.start()))}><Mic />{t.start}</button>
                )}
                <button className="icon" aria-pressed={typing} onClick={() => setKeyboard(!typing)} aria-label={t.type} title={t.type}><Keyboard /></button>
                {!task && paused ? <button onClick={() => act(api.interrupt('resume'))}><Play className="flip" />{t.resume}</button> : null}
                <button className="icon" onClick={() => (set({ messages: [], partial: '' }), act(api.session.reset()))} aria-label={t.newSession} title={t.newSession}><RotateCcw /></button>
                <button className="icon" onClick={() => act(api.window.showSettings())} aria-label={t.settings} title={t.settings}><Settings2 /></button>
              </div>
            </>
          )}
        </div>
      </div>
    </>
  )
}

function Head({ label }: { label: string }) {
  return (
    <div className="head">
      <svg viewBox="0 0 64 64" width="20" height="20" aria-hidden><path d="M7 33C19 12 45 12 57 33" fill="none" stroke="#eef3fa" strokeWidth="6" strokeLinecap="round" /><path d="M16 42c10 9.500 22 9.500 32 0" fill="none" stroke="#4d8dff" strokeWidth="5.500" strokeLinecap="round" /><path d="M32 21c1 8 3 10 11 11-8 1-10 3-11 11-1-8-3-10-11-11 8-1 10-3 11-11z" fill="#eef3fa" /></svg>
      {label && <b>{label}</b>}
      <i className="dot" />
    </div>
  )
}

/** Progress of one group of engines, or null when nothing of it is being fetched. */
function fetching(install: UiState['install'], group: RuntimeGroup): { got: number; total: number; unpacking: boolean } | null {
  const all = Object.values(install).filter((i) => i.group === group && i.phase !== 'failed')
  if (!all.some((i) => i.phase !== 'done')) return null
  return { got: all.reduce((n, i) => n + i.received, 0), total: all.reduce((n, i) => n + i.total, 0), unpacking: all.every((i) => i.phase !== 'download') }
}

function Preparing({ install }: { install: UiState['install'] }) {
  const t = useT()
  const group = (['hearing', 'speech', 'brain'] as const).find((g) => fetching(install, g))
  const p = group && fetching(install, group)
  if (!p) return <p className="loading"><LoaderCircle className="turn" />{t.warming}</p>
  return (
    <div className="fetch">
      <p><span>{t.fetching[group]}</span><b dir="ltr">{p.unpacking ? '' : `${(p.got / 1e9).toFixed(2)} / ${(p.total / 1e9).toFixed(2)} GB`}</b></p>
      <progress aria-label={t.fetching[group]} {...(p.unpacking ? {} : { value: p.got, max: p.total || 1 })} />
    </div>
  )
}

/** A new version waits here until the user has a moment for it. */
function Update({ onLater }: { onLater?: () => void }) {
  const t = useT()
  const version = useStore((s) => s.update.version)
  return (
    <div className="update">
      <p><b>{t.updateReady} <bdi>{version}</bdi></b><small>{t.updateReadyHint}</small></p>
      <button className="yes" onClick={() => act(api.updates.install())}>{t.updateNow}</button>
      {onLater && <button onClick={onLater}>{t.updateLater}</button>}
    </div>
  )
}

/** What exactly would run: an approval never hides the path, the address or the code behind its summary. */
function Details({ a }: { a: ApprovalRequest }) {
  const t = useT()
  const [left, setLeft] = useState(() => a.expiresAt - Date.now())
  useEffect(() => {
    const timer = setInterval(() => setLeft(a.expiresAt - Date.now()), 500)
    return () => clearInterval(timer)
  }, [a.expiresAt])
  return (
    <>
      <dl>{Object.entries(a.details).map(([k, v]) => <div key={k}><dt dir="ltr">{k}</dt><dd><pre dir="auto">{typeof v === 'string' ? v : JSON.stringify(v, null, 1)}</pre></dd></div>)}</dl>
      <small className="left">{t.expires} <b dir="ltr">{Math.max(0, Math.ceil(left / 1000))}</b> {t.seconds}</small>
    </>
  )
}

/** True for `ms` after `key` changes; what was there from the start is news only when `first` says so. */
function useFresh(key: string | undefined, ms: number, first = false): boolean {
  const [stale, setStale] = useState(first ? undefined : key)
  useEffect(() => {
    const timer = setTimeout(() => setStale(key), ms)
    return () => clearTimeout(timer)
  }, [key, ms])
  return key !== undefined && key !== stale
}

function Steps({ steps }: { steps: TaskStep[] }) {
  return (
    <ul>
      {steps.map((s) => (
        <li key={s.id} data-status={s.status}>
          {s.status === 'done' ? <Check /> : s.status === 'running' ? <LoaderCircle className="turn" /> : s.status === 'failed' ? <X /> : <i />}
          <span dir="auto">{s.status === 'done' || s.status === 'failed' ? s.result?.summary || s.title : s.title}</span>
        </li>
      ))}
    </ul>
  )
}

function Cards({ cards }: { cards: Understood[] }) {
  if (!cards.length) return null
  return <div className="cards">{cards.map((c) => <span key={c.key} data-stable={c.stable}>{c.colour && <i style={{ background: c.colour }} />}<bdi>{c.text}</bdi></span>)}</div>
}

function Type({ onDone }: { onDone: () => void }) {
  const t = useT()
  const [text, setText] = useState('')
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (text.trim()) void act(api.sendText(text.trim())); onDone() }} onKeyDown={(e) => e.key === 'Escape' && onDone()}>
      <input id="notch-command" autoFocus dir="auto" autoComplete="off" placeholder={t.type} value={text} onChange={(e) => setText(e.target.value)} />
      <button className="icon" aria-label={t.send}><SendHorizontal className="flip" /></button>
    </form>
  )
}

await connect()
createRoot(document.getElementById('root')!).render(<Notch />)
// After the first paint: the notch is on screen before the audio code is even read.
void import('../voice').then((v) => v.startVoiceBridge())
