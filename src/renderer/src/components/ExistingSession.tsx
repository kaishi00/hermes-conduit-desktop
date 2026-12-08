import { useEffect, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { t } from '@shared/i18n'
import { shownHostHttp } from '../gateway'
import { hostName } from '../state/hostNames'
import { ATTACH_SOCKET, attachInputFrame, attachListPath, attachSocketQuery, detachFrame, parseAttachFrame, parseAttachList, releaseControlFrame, takeControlFrame, type AttachList, type AttachSession } from '../state/terminalAttach'
import { resizeFrame } from '../state/terminals'

const message = (error: unknown) => error instanceof Error ? error.message : String(error)

/** Mounted only while this drawer tab is visible; leaving it always detaches. */
export function ExistingSession({ host, profile }: { host: string; profile?: string }) {
  const [list, setList] = useState<AttachList | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [refresh, setRefresh] = useState(0)
  const [session, setSession] = useState<AttachSession | null>(null)
  useEffect(() => {
    let live = true
    setList(null)
    setError(null)
    void shownHostHttp(host)('GET', attachListPath(profile)).then(raw => {
      if (live) setList(parseAttachList(raw))
    }).catch(error => { if (live) setError(message(error)) })
    return () => { live = false }
  }, [host, profile, refresh])
  useEffect(() => {
    const leave = () => setSession(null)
    const visibility = () => { if (document.hidden) leave() }
    window.addEventListener('blur', leave)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      window.removeEventListener('blur', leave)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [])
  return <section className="bench-attach" aria-label={t('Existing session')}>
    <div className="bench-attach-bar">
      <strong>{hostName(host)}</strong>
      {session ? <><span>{session.name}</span><button className="secondary small" onClick={() => { setSession(null); setRefresh(n => n + 1) }}>{t('Detach')}</button></> : <button className="secondary small" onClick={() => setRefresh(n => n + 1)}>{t('Refresh')}</button>}
    </div>
    {session ? <AttachedTerminal key={session.id} host={host} profile={profile} session={session} /> : <div className="bench-attach-picker">
      {error ? <p role="alert">{error}</p> : !list ? <p>{t('Loading…')}</p> : !list.available ? <p>{list.reason ?? t('Existing sessions aren’t available on this host.')}</p> : !list.sessions.length ? <p>{t('No tmux sessions. Start one on this host, then refresh.')}</p> : <ul>{list.sessions.map(row => <li key={row.id}><button className="secondary" onClick={() => setSession(row)}>{row.name}</button></li>)}</ul>}
      <p className="meta">{t('Connect read-only. Taking keyboard control is a separate step. Detaching never stops the session.')}</p>
    </div>}
  </section>
}

function AttachedTerminal({ host, profile, session }: { host: string; profile?: string; session: AttachSession }) {
  const element = useRef<HTMLDivElement>(null)
  const actions = useRef({ take: (_takeover: boolean) => {}, release: () => {} })
  const [connected, setConnected] = useState(false)
  const [mode, setMode] = useState<'view' | 'control'>('view')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (!element.current) return
    const term = new Terminal({ disableStdin: true, scrollback: 0, fontSize: 12.5, fontFamily: 'Menlo, Consolas, monospace' })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.open(element.current)
    let socket: string | null = null
    let disposed = false
    let stopped = false
    let controlling = false
    let ready = false
    let requested = false
    let pendingBytes = 0
    const send = (data: string) => { if (socket) window.conduit.liveSend(socket, data) }
    const viewOnly = () => { controlling = false; term.options.disableStdin = true; setMode('view') }
    const stop = () => {
      stopped = true
      ready = false
      requested = false
      viewOnly()
      setConnected(false)
      if (socket) { const old = socket; socket = null; window.conduit.liveClose(old) }
    }
    actions.current = {
      take: takeover => { if (ready && socket) { requested = true; send(takeControlFrame(takeover)) } },
      release: () => { requested = false; viewOnly(); send(releaseControlFrame()) }
    }
    const off = window.conduit.onLive(event => {
      if (disposed || event.id !== socket) return
      if (event.type === 'message') {
        const frame = parseAttachFrame(event.data)
        if (!frame) { setError(t('Invalid terminal data. Detach and refresh to reconnect.')); stop(); return }
        if (frame.type === 'hello') {
          if (frame.session.id !== session.id) { stop(); return }
          ready = true
          viewOnly()
          setConnected(true)
          send(resizeFrame(term.cols, term.rows))
        } else if (frame.type === 'control') {
          // A delayed grant after Release never re-enables input.
          controlling = ready && requested && frame.mode === 'control'
          if (frame.mode === 'view') requested = false
          if (!controlling && frame.mode === 'control') send(releaseControlFrame())
          term.options.disableStdin = !controlling
          setMode(controlling ? 'control' : 'view')
          setBusy(false)
          if (controlling) { setError(null); term.focus() }
        } else if (frame.type === 'output') {
          pendingBytes += frame.bytes.length
          if (pendingBytes > 1024 * 1024) { setError(t('Terminal output fell behind. Detach and refresh to reconnect.')); stop(); return }
          term.write(frame.bytes, () => { pendingBytes -= frame.bytes.length })
        } else if (frame.type === 'error') {
          requested = false
          viewOnly()
          setBusy(frame.code === 'busy')
          setError(frame.message)
        } else if (frame.type === 'exit') { setError(t('The session ended. Detach and refresh the session list.')); stop() }
      } else if (event.type === 'close' || event.type === 'error') {
        setError(t('Disconnected. Detach and refresh to reconnect read-only.'))
        stop()
      }
    })
    const typed = term.onData(data => {
      if (!ready || !controlling) return
      const frame = attachInputFrame(data)
      if (frame) send(frame)
      else setError(t('Input is too large. Send at most 16 KiB at a time.'))
    })
    const resized = term.onResize(({ cols, rows }) => { if (ready) send(resizeFrame(Math.max(2, Math.min(500, cols)), Math.max(2, Math.min(200, rows)))) })
    const observer = new ResizeObserver(() => { try { fit.fit() } catch { /* Not laid out yet. */ } })
    observer.observe(element.current)
    const background = () => stop()
    const visibility = () => { if (document.hidden) stop() }
    window.addEventListener('blur', background)
    document.addEventListener('visibilitychange', visibility)
    const timer = window.setTimeout(() => { if (!ready) { setError(t('Disconnected. Detach and refresh to reconnect read-only.')); stop() } }, 15_000)
    void window.conduit.liveOpen(ATTACH_SOCKET, attachSocketQuery(session, profile), host).then(opened => {
      if (disposed || stopped) { if (opened.ok) window.conduit.liveClose(opened.id); return }
      if (!opened.ok) { setError(opened.error); return }
      socket = opened.id
    }).catch(error => { if (!disposed) setError(message(error)) })
    return () => {
      disposed = true
      window.clearTimeout(timer)
      actions.current = { take: () => {}, release: () => {} }
      off()
      typed.dispose()
      resized.dispose()
      observer.disconnect()
      window.removeEventListener('blur', background)
      document.removeEventListener('visibilitychange', visibility)
      if (socket) { send(releaseControlFrame()); send(detachFrame()); window.conduit.liveClose(socket) }
      term.dispose()
    }
  }, [host, profile, session.id])
  return <>
    <div className="bench-attach-bar" role="status">
      <span>{connected ? t('Connected') : t('Disconnected')}</span>
      <span>{mode === 'control' ? t('Keyboard control') : t('Read-only')}</span>
      {mode === 'control' ? <button className="secondary small" onClick={() => actions.current.release()}>{t('Release keyboard control')}</button> : <button className="secondary small" disabled={!connected} onClick={() => actions.current.take(false)}>{t('Take keyboard control')}</button>}
    </div>
    {error ? <div className="bench-note" role="alert">{error}</div> : null}
    {busy && connected ? <div className="bench-note"><span>{t('Another Conduit client has control. Take over its keyboard control?')}</span><button className="secondary small" onClick={() => { setBusy(false); actions.current.take(true) }}>{t('Confirm takeover')}</button><button className="secondary small" onClick={() => setBusy(false)}>{t('Cancel')}</button></div> : null}
    <div className="bench-attach-terminal" ref={element} role="region" aria-label={t('Existing session terminal')} />
  </>
}
