/**
 * The Studio window: the productions the person opened, and one production
 * with its Stage, its Cut and the person's changes beside them.
 */
import { useCallback, useEffect, useState } from 'react'
import { secs, type Change, type ProductionEntry, type StudioView } from '@shared/studio'
import { t } from '@shared/i18n'
import { host } from './api'
import { Board } from './Board'
import { Cut, type CutFocus } from './Cut'
import { codexToml } from './layout'
import { Side } from './Side'
import { Stage, type StageFocus } from './Stage'

const LAST = 'conduit.studio.last'
const DETAIL = 'conduit.studio.detail'

/** Under the production's name: how many scenes and how long the Working Cut runs. */
function summary(v: StudioView): string {
  const n = v.plan.scenes.length
  const frames = v.cuts.working?.frames ?? 0
  const scenes = n === 1 ? t('1 scene') : t('{n} scenes', { n })
  return frames ? `${scenes} · ${secs(frames, v.cuts.working?.fps)} s` : scenes
}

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

/** A code box with a Copy button; a second press starts the "Copied" window again. */
export function CopyBlock({ code }: { code: string }) {
  // a count, not a flag: the label reverts 1.5 s after the press that set it, however many came before
  const [copies, setCopies] = useState(0)
  useEffect(() => {
    if (!copies) return
    const timer = setTimeout(() => setCopies(0), 1500)
    return () => clearTimeout(timer)
  }, [copies])
  return (
    <div className="code">
      <pre>{code}</pre>
      <button
        className="on"
        disabled={!code}
        onClick={() => {
          void navigator.clipboard.writeText(code).then(() => setCopies(n => n + 1), () => {})
        }}
      >
        {copies ? t('Copied') : t('Copy')}
      </button>
    </div>
  )
}

/**
 * Every way an agent comes in, as peers: the one MCP config for every
 * production (JSON for Claude and other MCP apps, TOML for Codex), Hermes
 * bots through the plugin, and inside a production Codex started by Studio.
 */
function AgentsSheet({ id, onClose }: { id?: string; onClose: () => void }) {
  const [config, setConfig] = useState('')
  useEffect(() => {
    void host()
      .mcpConfig()
      .then(c => setConfig(c ?? ''))
  }, [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="sheet-back" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={t('Bring in an agent')}>
        <header>
          <b className="grow">{t('Bring in an agent')}</b>
          <button className="x" title={t('Close')} onClick={onClose}>
            ×
          </button>
        </header>
        <p>{t('Add Conduit Studio to an agent once and it’s there for every production. Then ask the agent to join Conduit Studio: it joins the production you name, the one its folder belongs to, or the one open here.')}</p>
        <section className="way">
          <h4>Claude Code · Claude desktop · {t('other MCP apps')}</h4>
          <p className="dim">{t('Paste into the app’s MCP settings. Claude Code gets your changes the moment you send them.')}</p>
          <CopyBlock code={config} />
        </section>
        <section className="way">
          <h4>Codex</h4>
          <p className="dim">{t('Paste into ~/.codex/config.toml, then restart Codex or the ChatGPT app. Codex gets your changes when it next checks.')}</p>
          <CopyBlock code={codexToml(config)} />
          {id ? <StartCodex id={id} /> : null}
        </section>
        <section className="way">
          <h4>{t('Hermes bots')}</h4>
          <p className="dim">{t('Bots on your dashboards already have Studio through the Conduit plugin. Ask one in its chat to join.')}</p>
        </section>
      </div>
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
  if (!can?.ok) return null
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
    <details className="codex">
      <summary>{t('Or start Codex {version} here, so your changes reach it right away', { version: can.version ?? '' })}</summary>
      <p className="dim">{t('It works only inside this production’s folder.')}</p>
      <textarea rows={2} value={ask} placeholder={t('What should Codex do first? (optional)')} onChange={e => setAsk(e.target.value)} />
      <button className="on" disabled={busy} onClick={() => void start()}>
        {busy ? t('Starting Codex…') : t('Start Codex')}
      </button>
      {said ? <p className="dim">{said}</p> : null}
    </details>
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

const opened = (ms: number) => {
  const d = Math.round((Date.now() - ms) / 86_400_000)
  return d < 1 ? t('Opened today') : d === 1 ? t('Opened yesterday') : t('Opened {n} days ago', { n: d })
}

function Home({ onOpen }: { onOpen: (id: string) => void }) {
  const [list, setList] = useState<(ProductionEntry & { missing: boolean })[]>([])
  const [agents, setAgents] = useState(false)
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
        <button className="ghost" onClick={() => setAgents(true)}>
          {t('Bring in an agent')}
        </button>
        <button className="on" onClick={() => void host().openFolder().then(id => id && onOpen(id))}>
          {t('Open folder…')}
        </button>
      </header>
      <main>
        <p className="intro">{t('Make a video with your agents: watch their work live on the Stage, review the whole film in the Cut, and tell them what you want on exact frames. A production is a folder with the scene project in it.')}</p>
        <OffTip />
        {list.length ? (
          <div className="prods">
            {list.map(p => (
              <div
                className={'prod' + (p.missing ? ' missing' : '')}
                key={p.id}
                role="button"
                tabIndex={p.missing ? -1 : 0}
                aria-disabled={p.missing}
                onClick={() => !p.missing && void host().open(p.id).then(id => id && onOpen(id))}
                onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && !p.missing && (e.preventDefault(), void host().open(p.id).then(id => id && onOpen(id)))}
              >
                <span className="tile" aria-hidden="true">
                  {Array.from(p.title.trim())[0]?.toUpperCase() ?? '·'}
                </span>
                <div className="grow words">
                  <b>{p.title}</b>
                  <span className="dim path" title={p.folder}>
                    {p.folder}
                  </span>
                  <span className="dim">{p.missing ? t('folder not found') : opened(p.opened)}</span>
                </div>
                <button
                  className="x"
                  title={t('Remove from this list (the folder stays)')}
                  onClick={e => {
                    e.stopPropagation()
                    void host().forget(p.id).then(load)
                  }}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        ) : (
          <div className="dim empty">{t('No productions yet. Open the folder your agent builds the video in.')}</div>
        )}
      </main>
      {agents ? <AgentsSheet onClose={() => setAgents(false)} /> : null}
    </div>
  )
}

function Production({ id, onHome }: { id: string; onHome: () => void }) {
  const [v, setV] = useState<StudioView | null>(null)
  const [missing, setMissing] = useState(false)
  const [tab, setTab] = useState<'board' | 'stage' | 'cut' | null>(null)
  const [to, setTo] = useState<string | undefined>()
  const [agents, setAgents] = useState(false)
  const [setup, setSetup] = useState(false)
  // Overview: the film; Detail: the film with the sources behind it, what it uses and what it leaves out
  const [detail, setDetail] = useState(() => localStorage.getItem(DETAIL) === '1')
  const showDetail = (on: boolean) => {
    localStorage.setItem(DETAIL, on ? '1' : '0')
    setDetail(on)
  }
  const [stageFocus, setStageFocus] = useState<StageFocus | null>(null)
  const [cutFocus, setCutFocus] = useState<CutFocus | null>(null)
  /** Why an answer to a render command's ask didn't take (its answers file couldn't be written), for the person. */
  const [askFailed, setAskFailed] = useState<string | null>(null)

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
  /** Answers a render command's ask, and says so when the answer couldn't be kept (its file couldn't be written). */
  const answerCommand = (key: string, allow: boolean) => {
    void host()
      .act(id, { op: 'command', key, allow })
      .then(r => setAskFailed(r.error ?? null))
  }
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
        <button className="x back" title={t('All productions')} onClick={onHome}>
          ‹
        </button>
        <div className="title">
          <b>{v.title}</b>
          <span className="dim">{summary(v)}</span>
        </div>
        <span className="grow" />
        <div className="tabs seg" role="tablist">
          {(['board', 'stage', 'cut'] as const).map(k => (
            <button key={k} role="tab" aria-selected={shown === k} className={shown === k ? 'on' : ''} onClick={() => setTab(k)}>
              {k === 'board' ? t('Board@@studio') : k === 'stage' ? t('Stage@@studio') : t('Cut@@studio')}
            </button>
          ))}
        </div>
        {shown === 'cut' ? (
          <div className="tabs seg minor" role="group" aria-label={t('How much to show')}>
            <button className={detail ? '' : 'on'} title={t('The film')} onClick={() => showDetail(false)}>
              {t('Overview')}
            </button>
            <button className={detail ? 'on' : ''} title={t('The film with its sources: what it uses and what it leaves out')} onClick={() => showDetail(true)}>
              {t('Detail')}
            </button>
          </div>
        ) : null}
        <span className="grow" />
        <button className="faces" title={t('Bring in an agent')} onClick={() => setAgents(true)}>
          {live.length ? (
            live.map(a => (
              <span key={a.id} className={`face ${a.state}`} title={`${a.name}${a.status ? ' · ' + a.status : ''}`}>
                {Array.from(a.name)[0]?.toUpperCase()}
              </span>
            ))
          ) : (
            <span className="none">{t('Bring in an agent')}</span>
          )}
          <span className="plus" aria-hidden="true">
            +
          </span>
        </button>
        <button className={'ghost' + (setup ? ' pressed' : '')} onClick={() => setSetup(!setup)}>
          {t('Scenes…')}
        </button>
        <button className="ghost" title={v.folder} onClick={() => void host().act(v.id, { op: 'reveal' })}>
          {t('Show folder')}
        </button>
      </header>
      {v.problem ? <div className="problem">{v.problem}</div> : null}
      {askFailed ? <div className="problem">{askFailed}</div> : null}
      {v.commands
        .filter(c => c.allowed === null)
        .map(c => (
          <div key={c.key} className="problem ask-command" role="alert">
            <div>
              {t('{scenes} renders with a command on this computer. Run it?', { scenes: c.scenes.join(', ') })}
              <code>{c.line}</code>
            </div>
            <button onClick={() => answerCommand(c.key, true)}>{t('Run it')}</button>
            <button className="ghost" onClick={() => answerCommand(c.key, false)}>
              {t('Don’t run')}
            </button>
          </div>
        ))}
      {v.commands
        .filter(c => c.allowed === false)
        .map(c => (
          <div key={c.key} className="problem ask-command declined">
            <div>
              {t('{scenes} isn’t rendering: you said not to run its command.', { scenes: c.scenes.join(', ') })}
              <code>{c.line}</code>
            </div>
            <button className="ghost" onClick={() => answerCommand(c.key, true)}>
              {t('Run it after all')}
            </button>
          </div>
        ))}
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
            detail={detail}
            focus={cutFocus}
            onStage={(scene, at) => {
              if (v.stageScene !== scene) void host().act(v.id, { op: 'stage', scene })
              setTab('stage')
              setStageFocus({ seq: Date.now(), t: at })
            }}
          />
        )}
        <Side v={v} to={to} onTo={setTo} onJump={jump} onAgents={() => setAgents(true)} />
      </main>
      {agents ? <AgentsSheet id={v.id} onClose={() => setAgents(false)} /> : null}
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
