/**
 * The Studio window: the productions the person opened, and one production
 * with its Stage, its Cut and the person's changes beside them.
 */
import { useCallback, useEffect, useState } from 'react'
import type { Change, ProductionEntry, StudioView } from '@shared/studio'
import { t } from '@shared/i18n'
import { host } from './api'
import { Board } from './Board'
import { Cut, type CutFocus } from './Cut'
import { Side } from './Side'
import { Stage, type StageFocus } from './Stage'

const LAST = 'conduit.studio.last'

export function StudioApp() {
  // a chat's side panel opens the window on its production (?p=), else the one shown last
  const [id, setId] = useState<string | null>(() => new URLSearchParams(location.search).get('p') ?? localStorage.getItem(LAST))
  const open = (next: string | null) => {
    if (next) localStorage.setItem(LAST, next)
    else localStorage.removeItem(LAST)
    setId(next)
  }
  useEffect(() => host().onShow?.(next => open(next)), [])
  return id ? <Production key={id} id={id} onHome={() => open(null)} /> : <Home onOpen={open} />
}

/** The one MCP config for every production; inside a production, Codex can also be started there. */
function ConnectAgent({ id }: { id?: string }) {
  const [config, setConfig] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    void host().mcpConfig().then(setConfig)
  }, [])
  return (
    <div className="connect">
      <p>{t('Agents on this computer join through Conduit Studio’s MCP server. Add this once to the agent’s MCP settings (Claude Code, Claude desktop or any MCP client); it’s the same for every production. Then ask the agent to join Conduit Studio: it joins the production you name, the one its folder belongs to, or the one open here.')}</p>
      <pre>{config ?? ''}</pre>
      <button
        className="on"
        onClick={() => {
          if (!config) return
          void navigator.clipboard.writeText(config)
          setCopied(true)
          setTimeout(() => setCopied(false), 1500)
        }}
      >
        {copied ? t('Copied') : t('Copy')}
      </button>
      <p className="dim">{t('Claude Code gets your changes the moment you send them. Other agents get them when they next check.')}</p>
      {id ? <StartCodex id={id} /> : null}
    </div>
  )
}

/** Codex, started by Studio in the production's folder: it gets changes at once, and picks up its thread after a restart. */
function StartCodex({ id }: { id: string }) {
  const [can, setCan] = useState<{ ok: boolean; version?: string; why?: string } | null>(null)
  const [ask, setAsk] = useState('')
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<string | null>(null)
  useEffect(() => {
    void host()
      .act(id, { op: 'codex-check' })
      .then(r => setCan((r.ok as { ok: boolean; version?: string; why?: string } | undefined) ?? { ok: false, why: r.error }))
  }, [id])
  if (!can) return null
  if (!can.ok) return <p className="dim">{t('Codex: {why}', { why: can.why ?? '' })}</p>
  const start = async () => {
    setBusy(true)
    const r = await host().act(id, { op: 'codex-start', text: ask })
    const out = r.ok as { ok: boolean; why?: string } | undefined
    setBusy(false)
    if (out?.ok) {
      setAsk('')
      setSaid(t('Codex is on it. Its work shows on the Stage and in the activity.'))
    } else setSaid(t('Codex didn’t start: {why}', { why: out?.why ?? r.error ?? '' }))
  }
  return (
    <div className="codex">
      <p>{t('Or let Studio start Codex {version} in this production’s folder. It works only inside that folder and gets your changes the moment you send them.', { version: can.version ?? '' })}</p>
      <textarea rows={2} value={ask} placeholder={t('What should Codex do first? (optional)')} onChange={e => setAsk(e.target.value)} />
      <button className="on" disabled={busy} onClick={() => void start()}>
        {busy ? t('Starting Codex…') : t('Start Codex')}
      </button>
      {said ? <p className="dim">{said}</p> : null}
    </div>
  )
}

const TIP_KEY = 'conduit.studio.offTipSeen'

/** Studio is on by default (Eric, 2026-12-10): the home says once how to turn it off, so nothing of it runs. */
function OffTip() {
  const [seen, setSeen] = useState(() => localStorage.getItem(TIP_KEY) === '1')
  if (seen) return null
  const dismiss = () => {
    localStorage.setItem(TIP_KEY, '1')
    setSeen(true)
  }
  return (
    <div className="card row tip">
      <div className="grow dim">{t('Not making videos? Turn Studio off in {place}, and none of it runs.', { place: `${t('Settings')} > ${t('Browser & this computer')}` })}</div>
      <button onClick={() => host().openSettings()}>{t('Open Settings')}</button>
      <button className="x" title={t('Hide this tip')} onClick={dismiss}>
        ×
      </button>
    </div>
  )
}

function Home({ onOpen }: { onOpen: (id: string) => void }) {
  const [list, setList] = useState<(ProductionEntry & { missing: boolean })[]>([])
  const [connect, setConnect] = useState(false)
  const load = useCallback(() => void host().list().then(setList), [])
  useEffect(() => {
    load()
    return host().onChanged(load)
  }, [load])
  return (
    <div className="home">
      <header>
        <b>{t('Conduit Studio')}</b>
        <span className="grow" />
        <button onClick={() => setConnect(!connect)}>{t('Connect an agent')}</button>
        <button className="on" onClick={() => void host().openFolder().then(id => id && onOpen(id))}>
          {t('Open folder…')}
        </button>
      </header>
      <main>
        <p className="intro">{t('Make a video with your agents: watch their work live on the Stage, review the whole film in the Cut, and tell them what you want on exact frames. A production is a folder with the scene project in it.')}</p>
        <OffTip />
        {connect ? <ConnectAgent /> : null}
        {list.length ? (
          list.map(p => (
            <div className="card row" key={p.id}>
              <div className="grow">
                <b>{p.title}</b>
                <div className="dim">
                  {p.folder}
                  {p.missing ? ` · ${t('folder not found')}` : ''}
                </div>
              </div>
              <button disabled={p.missing} onClick={() => void host().open(p.id).then(id => id && onOpen(id))}>
                {t('Open')}
              </button>
              <button className="x" title={t('Remove from this list (the folder stays)')} onClick={() => void host().forget(p.id).then(load)}>
                ×
              </button>
            </div>
          ))
        ) : (
          <div className="dim empty">{t('No productions yet. Open the folder your agent builds the video in.')}</div>
        )}
      </main>
    </div>
  )
}

function Production({ id, onHome }: { id: string; onHome: () => void }) {
  const [v, setV] = useState<StudioView | null>(null)
  const [missing, setMissing] = useState(false)
  const [tab, setTab] = useState<'board' | 'stage' | 'cut' | null>(null)
  const [to, setTo] = useState<string | undefined>()
  const [connect, setConnect] = useState(false)
  const [setup, setSetup] = useState(false)
  const [stageFocus, setStageFocus] = useState<StageFocus | null>(null)
  const [cutFocus, setCutFocus] = useState<CutFocus | null>(null)

  useEffect(() => {
    let frame = 0
    const load = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() =>
        void host()
          .view(id)
          .then(next => (next ? setV(next) : setMissing(true)))
      )
    }
    load()
    const off = host().onChanged(changed => changed === id && load())
    return () => (off(), cancelAnimationFrame(frame))
  }, [id])

  const live = v?.agents.filter(a => a.state !== 'gone') ?? []
  useEffect(() => {
    if (!to || !live.some(a => a.id === to)) setTo(live[0]?.id)
  }, [live, to])

  if (missing)
    return (
      <div className="home">
        <main>
          <div className="dim empty">{t('That production is no longer open.')}</div>
          <button onClick={onHome}>{t('All productions')}</button>
        </main>
      </div>
    )
  if (!v) return <div className="home" />
  // the Board is where a production with beats and nothing made yet starts; otherwise the Stage
  const shown = tab ?? (v.board.length && !v.plan.scenes.length ? 'board' : 'stage')

  const jump = (ch: Change) => {
    if (ch.beat) return setTab('board')
    if (ch.cutFrames && ch.cut) {
      setTab('cut')
      setCutFocus({ seq: Date.now(), cut: ch.cut, frames: ch.cutFrames as [number, number], track: ch.track ?? 'picture' })
    } else if (ch.scene) {
      setTab('stage')
      if (v.stageScene !== ch.scene) void host().act(v.id, { op: 'stage', scene: ch.scene })
      setStageFocus({ seq: Date.now(), t: ch.t ?? 0 })
    }
  }
  const empty = !v.plan.scenes.length && !v.stageScene

  return (
    <div className="studio">
      <header>
        <button className="x" title={t('All productions')} onClick={onHome}>
          ‹
        </button>
        <b>{v.title}</b>
        <div className="tabs">
          <button className={shown === 'board' ? 'on' : ''} onClick={() => setTab('board')}>
            {t('Board@@studio')}
          </button>
          <button className={shown === 'stage' ? 'on' : ''} onClick={() => setTab('stage')}>
            {t('Stage@@studio')}
          </button>
          <button className={shown === 'cut' ? 'on' : ''} onClick={() => setTab('cut')}>
            {t('Cut@@studio')}
          </button>
        </div>
        <span className="grow" />
        {live.map(a => (
          <span key={a.id} className="chip" title={a.status ?? ''}>
            <span className={`dot ${a.state}`} /> {a.name}
          </span>
        ))}
        <button onClick={() => setSetup(!setup)}>{t('Scenes…')}</button>
        <button onClick={() => setConnect(!connect)}>{t('Connect an agent')}</button>
        <button onClick={() => void host().act(v.id, { op: 'reveal' })}>{t('Show folder')}</button>
      </header>
      {v.problem ? <div className="problem">{v.problem}</div> : null}
      {connect ? <ConnectAgent id={v.id} /> : null}
      {setup || (empty && shown !== 'board') ? <SceneSetup v={v} /> : null}
      <main>
        {shown === 'board' ? (
          <Board
            v={v}
            to={to}
            onScene={scene => {
              if (v.stageScene !== scene) void host().act(v.id, { op: 'stage', scene })
              setTab('stage')
              setStageFocus({ seq: Date.now(), t: 0 })
            }}
          />
        ) : shown === 'stage' ? (
          <Stage v={v} to={to} focus={stageFocus} />
        ) : (
          <Cut
            v={v}
            to={to}
            focus={cutFocus}
            onStage={(scene, at) => {
              if (v.stageScene !== scene) void host().act(v.id, { op: 'stage', scene })
              setTab('stage')
              setStageFocus({ seq: Date.now(), t: at })
            }}
          />
        )}
        <Side v={v} to={to} onTo={setTo} onJump={jump} />
      </main>
    </div>
  )
}

function SceneSetup({ v }: { v: StudioView }) {
  const [url, setUrl] = useState(v.page)
  const music = v.plan.music
  return (
    <div className="setup">
      <p>{t('A scene is a page your agent serves (a dev server such as Vite), or a video clip: footage or a generated shot. Ask your agent to join Conduit Studio and it sets up the scenes, or add clips yourself.')}</p>
      <div className="row">
        <span className="dim">{t('Scene page address')}</span>
        <input className="grow" value={url} onChange={e => setUrl(e.target.value)} onKeyDown={e => e.key === 'Enter' && void host().act(v.id, { op: 'configure', sceneUrl: url })} />
        <button className="on" disabled={url === v.page} onClick={() => void host().act(v.id, { op: 'configure', sceneUrl: url })}>
          {t('Save')}
        </button>
      </div>
      <div className="row">
        <button onClick={() => void host().act(v.id, { op: 'add-clips' })}>{t('Add clips…')}</button>
        <button onClick={() => void host().act(v.id, { op: 'music' })}>{music ? t('Music: {name}', { name: music.split(/[\\/]/).pop() ?? music }) : t('Music…')}</button>
        {music && (
          <button className="x" title={t('Take the music out of the Cut')} onClick={() => void host().act(v.id, { op: 'no-music' })}>
            ×
          </button>
        )}
      </div>
    </div>
  )
}
