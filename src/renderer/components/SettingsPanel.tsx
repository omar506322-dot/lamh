import { useEffect, useState, type ReactNode } from 'react'
import logo from '../assets/logo.svg'
import type { BrainLevel, BrainProviderId, MemoryItem, Settings, VoiceProviderId } from '@shared/contracts'
import { act, api, refresh, useStore, useT } from '../store'
import { providerNames } from '../i18n'
import { Activity } from './Activity'

type Section = 'activity' | 'voice' | 'brain' | 'keys' | 'privacy' | 'memory' | 'cost' | 'tools' | 'updates' | 'debug'
const patch = (p: Partial<Settings>) => act(api.settings.update(p))

export function SettingsPanel() {
  const t = useT()
  const lang = useStore((x) => x.settings.uiLanguage)
  const notice = useStore((x) => x.notice)
  const [section, setSection] = useState<Section>('activity')
  useEffect(() => {
    document.documentElement.lang = lang
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr'
  }, [lang])
  const View = views[section]
  return (
    <div className="settings">
      <nav>
        <h1><img src={logo} alt="" width={26} height={26} />{t.name}</h1>
        {(Object.keys(t.sections) as Section[]).map((s) => <button key={s} aria-current={s === section} onClick={() => setSection(s)}>{t.sections[s]}</button>)}
      </nav>
      <main className="scroll">
        <h2>{t.sections[section]}</h2>
        {notice && <p className="notice" role="alert" dir="auto">{notice}</p>}
        <View />
      </main>
    </div>
  )
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <label className="row"><span>{label}{hint && <small>{hint}</small>}</span>{children}</label>
}
function Toggle({ label, hint, value, onChange }: { label: string; hint?: string; value: boolean; onChange: (v: boolean) => void }) {
  return <Row label={label} hint={hint}><input type="checkbox" role="switch" checked={value} onChange={(e) => onChange(e.target.checked)} /></Row>
}

/** Slider that saves on release, so dragging does not restart the voice engine dozens of times. */
function Slider({ label, hint, value, min, max, step, onCommit }: { label: string; hint?: string; value: number; min: number; max: number; step: number; onCommit: (v: number) => void }) {
  const [v, setV] = useState(value)
  useEffect(() => setV(value), [value])
  const commit = () => v !== value && onCommit(v)
  return <Row label={label} hint={hint}><input type="range" min={min} max={max} step={step} value={v} onChange={(e) => setV(+e.target.value)} onPointerUp={commit} onKeyUp={commit} onBlur={commit} /></Row>
}

function useDevices() {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  useEffect(() => {
    const load = () => void navigator.mediaDevices.enumerateDevices().then(setDevices)
    load()
    navigator.mediaDevices.addEventListener('devicechange', load)
    return () => navigator.mediaDevices.removeEventListener('devicechange', load)
  }, [])
  return devices
}

const VOICES: Record<VoiceProviderId, string[]> = {
  local: ['kareem', 'supertonic:0', 'supertonic:1', 'supertonic:2', 'supertonic:3', 'supertonic:4', 'supertonic:5', 'supertonic:6', 'supertonic:7', 'supertonic:8', 'supertonic:9'],
  'openai-realtime': ['marin', 'cedar', 'alloy', 'ash', 'ballad', 'coral', 'echo', 'sage', 'shimmer', 'verse'],
  'gemini-live': ['Kore', 'Puck', 'Charon', 'Fenrir', 'Aoede', 'Leda', 'Orus', 'Zephyr']
}

function Runtime() {
  const t = useT()
  const ready = useStore((s) => s.runtimeReady)
  const install = useStore((s) => s.install)
  const active = Object.values(install).filter((i) => i.group === 'hearing').filter((i) => i.phase === 'download' || i.phase === 'extract')
  const failed = Object.values(install).find((i) => i.phase === 'failed')
  if (ready) return <p className="hint ok">{t.runtimeReady}</p>
  const got = active.reduce((n, i) => n + i.received, 0)
  const total = active.reduce((n, i) => n + i.total, 0)
  return (
    <div className="card">
      <h3>{t.runtimeTitle}</h3>
      <p>{t.runtimeMissing}</p>
      {failed && <p className="bad" dir="auto">{failed.error}</p>}
      {active.length ? <p><progress value={got} max={total || 1} /> <b dir="ltr">{(got / 1e6).toFixed(0)} / {(total / 1e6).toFixed(0)} MB</b></p> : <button className="yes" onClick={() => act(api.installRuntime())}>{t.runtimeInstall}</button>}
    </div>
  )
}

function Voice() {
  const t = useT()
  const s = useStore((x) => x.settings)
  const keys = useStore((x) => x.keys)
  const v = s.voice
  const set = (p: Partial<Settings['voice']>) => patch({ voice: { ...v, ...p } })
  const devices = useDevices()
  const options = (kind: MediaDeviceKind) => devices.filter((d) => d.kind === kind && d.deviceId !== 'default' && d.deviceId !== 'communications' && d.label)
  const missing = (v.provider === 'openai-realtime' && !keys.openai) || (v.provider === 'gemini-live' && !keys.gemini)
  return (
    <>
      <Row label={t.voiceProvider}>
        <select value={v.provider} onChange={(e) => set({ provider: e.target.value as VoiceProviderId })}>
          {(Object.keys(t.voices) as VoiceProviderId[]).map((p) => <option key={p} value={p} disabled={s.freeOnly && p === 'openai-realtime'}>{t.voices[p]}</option>)}
        </select>
      </Row>
      <p className="hint">{t.stopHint}</p>
      {missing && <p className="hint bad">{t.keyMissing}</p>}
      {v.provider === 'gemini-live' && <p className="hint">{t.geminiFreeNote}</p>}
      {v.provider === 'local' && <Runtime />}
      {v.provider === 'local' && (
        <Row label={t.hearingBy} hint={t.hearingHint}>
          <select value={v.hearing} onChange={(e) => set({ hearing: e.target.value as Settings['voice']['hearing'] })}>{(['local', 'gemini'] as const).map((h) => <option key={h} value={h} disabled={h === 'gemini' && !keys.gemini}>{t.hearings[h]}</option>)}</select>
        </Row>
      )}
      <Row label={t.voice}>
        <select value={v.voiceId[v.provider]} onChange={(e) => set({ voiceId: { ...v.voiceId, [v.provider]: e.target.value } })}>{VOICES[v.provider].map((x) => <option key={x}>{x}</option>)}</select>
      </Row>
      {v.provider !== 'gemini-live' && <Slider label={t.speed} value={v.speed} min={0.7} max={1.4} step={0.05} onCommit={(speed) => set({ speed })} />}
      <Toggle label={t.speak} value={v.speakReplies} onChange={(speakReplies) => set({ speakReplies })} />
      <Row label={t.mic}>
        <select value={v.inputDeviceId} onChange={(e) => set({ inputDeviceId: e.target.value })}><option value="default">{t.systemDefault}</option>{options('audioinput').map((d) => <option key={d.deviceId} value={d.deviceId}>{d.label}</option>)}</select>
      </Row>
      <Row label={t.speaker}>
        <select value={v.outputDeviceId} onChange={(e) => set({ outputDeviceId: e.target.value })}><option value="default">{t.systemDefault}</option>{options('audiooutput').map((d) => <option key={d.deviceId} value={d.deviceId}>{d.label}</option>)}</select>
      </Row>
      <Slider label={t.sensitivity} hint={t.sensitivityHint} value={v.sensitivity} min={0} max={1} step={0.05} onCommit={(sensitivity) => set({ sensitivity })} />
      <Toggle label={t.ignorePc} hint={t.ignorePcHint} value={v.ignorePcSound} onChange={(ignorePcSound) => set({ ignorePcSound })} />
      <Toggle label={t.noise} value={v.noiseSuppression} onChange={(noiseSuppression) => set({ noiseSuppression })} />
      <Toggle label={t.echo} value={v.echoCancellation} onChange={(echoCancellation) => set({ echoCancellation })} />
      <Row label={t.language}><select value={s.uiLanguage} onChange={(e) => patch({ uiLanguage: e.target.value as Settings['uiLanguage'] })}><option value="ar">العربية</option><option value="en">English</option></select></Row>
    </>
  )
}

function Brain() {
  const t = useT()
  const brain = useStore((s) => s.settings.brain)
  const keys = useStore((s) => s.keys)
  const freeOnly = useStore((s) => s.settings.freeOnly)
  const levels = brain.levels ?? ({} as NonNullable<typeof brain.levels>)
  const [draft, setDraft] = useState(levels)
  const save = (next: typeof draft) => {
    setDraft(next)
    // What could not be saved must not look saved.
    void patch({ brain: { ...brain, levels: next } }).then((saved) => { if (!saved) setDraft(levels) })
  }
  return (
    <>
      <div className="levels" role="radiogroup" aria-label={t.level}>
        {(Object.keys(t.levels) as BrainLevel[]).map((l) => <button key={l} role="radio" aria-checked={brain.level === l} title={t.levelHints[l]} onClick={() => patch({ brain: { ...brain, level: l } })}>{t.levels[l]}</button>)}
      </div>
      {(Object.keys(t.levels) as BrainLevel[]).map((l) => {
        const cur = draft[l]
        return (
          <fieldset key={l}>
            <legend>{t.levels[l]}<small>{t.levelHints[l]}</small></legend>
            <select aria-label={t.provider} value={cur?.provider ?? ''} onChange={(e) => { const next = { ...draft }; if (e.target.value) next[l] = { provider: e.target.value as BrainProviderId, model: '' }; else delete next[l]; save(next) }}>
              <option value="">{t.defaultValue}</option>
              {(Object.keys(providerNames) as BrainProviderId[]).map((p) => <option key={p} value={p} disabled={p !== 'local' && (!keys[p] || (freeOnly && p !== 'gemini'))}>{providerNames[p]}</option>)}
            </select>
            {cur && <input aria-label={t.model} dir="ltr" placeholder={t.defaultValue} value={cur.model} onChange={(e) => setDraft({ ...draft, [l]: { ...cur, model: e.target.value.trim() } })} onBlur={() => save(draft)} />}
          </fieldset>
        )
      })}
      <Row label={t.localModel}><input dir="ltr" defaultValue={brain.localModelPath ?? ''} onBlur={(e) => patch({ brain: { ...brain, localModelPath: e.target.value.trim() } })} /></Row>
    </>
  )
}

function Keys() {
  const t = useT()
  const keys = useStore((s) => s.keys)
  const [draft, setDraft] = useState<Partial<Record<BrainProviderId, string>>>({})
  return (
    <>
      <p className="hint">{t.keysHint}</p>
      {(['openai', 'gemini', 'anthropic', 'openrouter'] as const).map((p) => (
        <form key={p} className="row" onSubmit={async (e) => { e.preventDefault(); await act(api.keys.set(p, draft[p]!.trim())); setDraft({ ...draft, [p]: '' }); await refresh() }}>
          <span>{providerNames[p]}<small className={keys[p] ? 'ok' : ''}>{keys[p] ? t.keySaved : t.keyNone}</small></span>
          <input id={`key-${p}`} type="password" dir="ltr" autoComplete="off" aria-label={providerNames[p]} placeholder={t.keyPlaceholder} value={draft[p] ?? ''} onChange={(e) => setDraft({ ...draft, [p]: e.target.value })} />
          <button disabled={!draft[p]?.trim()}>{t.save}</button>
          {keys[p] && <button type="button" onClick={async () => { await act(api.keys.remove(p)); await refresh() }}>{t.remove}</button>}
        </form>
      ))}
    </>
  )
}

function Privacy() {
  const t = useT()
  const vision = useStore((s) => s.settings.vision)
  return (
    <>
      <Toggle label={t.vision} hint={t.visionHint} value={vision.enabled} onChange={(enabled) => patch({ vision: { ...vision, enabled } })} />
      <Toggle label={t.cloudVision} hint={t.cloudVisionHint} value={vision.shareWithCloud} onChange={(shareWithCloud) => patch({ vision: { ...vision, shareWithCloud } })} />
    </>
  )
}

function Memory() {
  const t = useT()
  const enabled = useStore((s) => s.settings.memory.enabled)
  const [items, setItems] = useState<MemoryItem[]>([])
  const [editing, setEditing] = useState<{ id: number; text: string } | null>(null)
  const load = async () => setItems((await act(api.memory.list())) ?? [])
  useEffect(() => void load(), [])
  return (
    <>
      <Toggle label={t.memoryOn} value={enabled} onChange={(v) => patch({ memory: { enabled: v } })} />
      {items.length === 0 && <p className="empty">{t.memoryEmpty}</p>}
      <ul className="memories">
        {items.map((m) => (
          <li key={m.id}>
            <small>{t.memoryKinds[m.kind]}{m.scope && <bdi> {m.scope}</bdi>}</small>
            {editing?.id === m.id ? (
              <form onSubmit={async (e) => { e.preventDefault(); await act(api.memory.update(m.id, editing.text)); setEditing(null); await load() }}>
                <input autoFocus dir="auto" value={editing.text} onChange={(e) => setEditing({ id: m.id, text: e.target.value })} /><button>{t.save}</button><button type="button" onClick={() => setEditing(null)}>{t.cancel}</button>
              </form>
            ) : (
              <><p dir="auto">{m.text}</p><button onClick={() => setEditing({ id: m.id, text: m.text })}>{t.edit}</button><button onClick={async () => { await act(api.memory.remove(m.id)); await load() }}>{t.remove}</button></>
            )}
          </li>
        ))}
      </ul>
      {items.length > 0 && <button className="danger" onClick={async () => { await act(api.memory.clear()); await load() }}>{t.memoryClear}</button>}
    </>
  )
}

const usd = (n: number) => `$${n.toFixed(n < 1 ? 4 : 2)}`

function Cost() {
  const t = useT()
  const cost = useStore((s) => s.cost)
  const budget = useStore((s) => s.settings.budgetMonthlyUsd)
  const rows = cost?.byModel ?? []
  const freeOnly = useStore((s) => s.settings.freeOnly)
  return (
    <>
      <Toggle label={t.freeOnly} hint={t.freeOnlyHint} value={freeOnly} onChange={(v) => patch({ freeOnly: v })} />
      <div className="figures">{([['session', cost?.session], ['today', cost?.today], ['month', cost?.month]] as const).map(([k, v]) => <div key={k}><b dir="ltr">{usd(v ?? 0)}</b><span>{t[k]}</span></div>)}</div>
      <Row label={t.budget} hint={t.budgetHint}><input type="number" min={0} step={1} dir="ltr" defaultValue={budget ?? ''} onBlur={(e) => patch({ budgetMonthlyUsd: +e.target.value > 0 ? +e.target.value : null })} /></Row>
      {!!cost?.unpriced && <p className="hint bad">{t.unpriced}: {cost.unpriced}</p>}
      {rows.length ? <table><tbody>{rows.map((r) => <tr key={r.provider + r.model}><th dir="ltr">{r.model}</th><td>{r.calls} {t.calls}</td><td dir="ltr">{r.usd === null ? t.unknownPrice : usd(r.usd)}</td></tr>)}</tbody></table> : <p className="empty">{t.noUsage}</p>}
    </>
  )
}

function Tools() {
  const t = useT()
  const servers = useStore((s) => s.settings.mcpServers)
  const change = (i: number, p: Partial<Settings['mcpServers'][number]>) => patch({ mcpServers: servers.map((x, j) => (j === i ? { ...x, ...p } : x)) })
  const [id, setId] = useState('')
  const [url, setUrl] = useState('')
  return (
    <>
      <p className="hint">{t.mcpHint}</p>
      {servers.map((s, i) => (
        <div className="row" key={s.id}>
          <span dir="ltr">{s.id}<small>{s.url ?? [s.command, ...(s.args ?? [])].join(' ')}</small></span>
          <button onClick={() => patch({ mcpServers: servers.filter((_, j) => j !== i) })}>{t.remove}</button>
          <input type="checkbox" role="switch" aria-label={`${s.id}: ${t.enabled}`} checked={s.enabled} onChange={(e) => change(i, { enabled: e.target.checked })} />
        </div>
      ))}
      <form className="row" onSubmit={(e) => { e.preventDefault(); void patch({ mcpServers: [...servers.filter((s) => s.id !== id), { id, transport: 'http', url, enabled: true }] }); setId(''); setUrl('') }}>
        <input id="mcp-id" dir="ltr" placeholder="id" pattern="[a-z0-9_\-]+" required value={id} onChange={(e) => setId(e.target.value)} />
        <input id="mcp-url" dir="ltr" type="url" placeholder="http://127.0.0.1:8000/mcp" required aria-label={t.address} value={url} onChange={(e) => setUrl(e.target.value)} />
        <button>{t.save}</button>
      </form>
    </>
  )
}

function Updates() {
  const t = useT()
  const u = useStore((s) => s.update)
  const auto = useStore((s) => s.settings.autoUpdate)
  const working = u.phase === 'checking' || u.phase === 'downloading'
  return (
    <>
      <Row label={t.version}><b dir="ltr">{u.current}</b></Row>
      <Toggle label={t.updateAuto} hint={t.updateAutoHint} value={auto} onChange={(autoUpdate) => patch({ autoUpdate })} />
      <p className={`hint ${u.phase === 'failed' ? 'bad' : u.phase === 'latest' || u.phase === 'ready' ? 'ok' : ''}`} role="status">{u.error ?? t.updatePhases[u.phase]} {u.version && <bdi>{u.version}</bdi>}</p>
      {u.phase === 'downloading' && <progress aria-label={t.updatePhases.downloading} value={u.percent} max={100} />}
      <div className="row">
        {u.phase === 'ready' ? <button className="yes" onClick={() => act(api.updates.install())}>{t.updateNow}</button> : <button disabled={working || u.phase === 'off'} onClick={() => act(api.updates.check())}>{t.updateCheck}</button>}
        <button onClick={() => act(api.updates.notes())}>{t.whatsNew}</button>
      </div>
    </>
  )
}

function Debug() {
  const t = useT()
  const debug = useStore((s) => s.settings.debug)
  const [d, setD] = useState<Awaited<ReturnType<typeof api.diagnostics>>>()
  useEffect(() => {
    if (!debug) return
    const load = () => void act(api.diagnostics()).then((x) => x && setD(x))
    load()
    const timer = setInterval(load, 2000)
    return () => clearInterval(timer)
  }, [debug])
  return (
    <>
      <Toggle label={t.debugMode} value={debug} onChange={(v) => patch({ debug: v })} />
      {debug && d && (
        <>
          <p className={`hint ${d.auditOk ? 'ok' : 'bad'}`}>{d.auditOk ? t.auditOk : t.auditBad}</p>
          {d.system && <div className="figures"><div><b dir="ltr">{d.system.appMemoryMb.toFixed(0)} MB</b><span>{t.memoryUse}</span></div><div><b dir="ltr">{d.system.cpuPercent.toFixed(0)}%</b><span>{t.cpu}</span></div><div><b dir="ltr">{d.system.gpuPercent === null ? '—' : `${d.system.gpuPercent.toFixed(0)}%`}</b><span>{t.gpu}</span></div></div>}
          <table><thead><tr><th /><th>{t.count}</th><th>{t.median}</th><th>{t.p95}</th></tr></thead><tbody>{d.metrics.map((m) => <tr key={m.name}><th>{t.metrics[m.name]}</th><td dir="ltr">{m.count}</td><td dir="ltr">{m.name.endsWith('_ms') ? `${m.p50.toFixed(0)} ms` : ''}</td><td dir="ltr">{m.name.endsWith('_ms') ? `${m.p95.toFixed(0)} ms` : ''}</td></tr>)}</tbody></table>
          <ul className="log">{d.health.map((h) => <li key={h.component} data-ok={h.ok}><b dir="ltr">{h.component}</b><span dir="auto">{h.message}</span></li>)}</ul>
          <pre dir="ltr">{Object.entries(d.versions).map(([k, v]) => `${k} ${v}`).join('\n')}</pre>
        </>
      )}
    </>
  )
}

const views: Record<Section, () => ReactNode> = { activity: Activity, voice: Voice, brain: Brain, keys: Keys, privacy: Privacy, memory: Memory, cost: Cost, tools: Tools, updates: Updates, debug: Debug }
