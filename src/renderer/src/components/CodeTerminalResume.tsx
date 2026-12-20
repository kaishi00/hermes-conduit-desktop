import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Terminal } from '@xterm/xterm'
import { t } from '@shared/i18n'
import { shownHostHttp } from '../gateway'
import { parseList, resumeListPath, TERMINALS_RETRY_MS, type TerminalRow } from '../state/terminals'
import { TERMINAL_MENU_ACTIONS } from '../state/terminalMenu'
import { TerminalView } from './TerminalDrawer'
import { TerminalScrollButtons } from './TerminalScrollButtons'
import { TerminalSearchForm } from './TerminalSearchForm'
import { TerminalZoomControls } from './TerminalZoomControls'
import { Icon } from './icons'

const clampFont = (value: number) => Math.max(9, Math.min(32, value))

type ResumeScreen =
  | { kind: 'loading' }
  | { kind: 'list'; rows: TerminalRow[] }
  | { kind: 'notice'; text: string }
  | { kind: 'terminal'; row: TerminalRow; status: 'active' | 'disconnected' | 'ended' }

/** A folder-independent view of the already running shells on the selected profile.
 * Keyed by dashboard and profile by Code; neither its selections nor its sockets
 * survive switching to another workspace.
 */
export function CodeTerminalResume({ host, hostLabel, profile, connected, onBack, backLabel }: {
  host: string
  hostLabel: string
  profile?: string
  connected: boolean
  onBack: () => void
  backLabel: string
}) {
  const [screen, setScreen] = useState<ResumeScreen>({ kind: 'loading' })
  const [clients] = useState(() => new Map<string, Terminal>())
  const [retrying, setRetrying] = useState(false)
  const [font, setFont] = useState(12.5)
  const [searching, setSearching] = useState(false)
  const request = useRef(0)
  const page = useRef<HTMLElement>(null)
  const pane = useRef<HTMLDivElement>(null)
  // Rows whose socket is open now; paging a fullscreen program needs one.
  const liveSockets = useRef(new Set<string>())
  // Read on mount over a connection, and again after a reconnect while a list or
  // notice was on screen; a resumed terminal keeps its own Reconnect instead.
  const reread = useRef(true)
  const screenKind = useRef(screen.kind)
  screenKind.current = screen.kind
  const http = useMemo(() => shownHostHttp(host), [host])
  // One GET for the selected profile without root: no need to know the chat or
  // directory. Do not offer stopped or ambiguous entries even on a bad response.
  const read = useCallback(async (resume?: TerminalRow, keep = false) => {
    const revision = ++request.current
    setRetrying(false)
    setScreen(current => keep && (current.kind === 'notice' || current.kind === 'list') ? current : { kind: 'loading' })
    try {
      const result = parseList(await http('GET', resumeListPath(profile), undefined, 8000))
      if (revision !== request.current) return
      if (!result.available) {
        setScreen({ kind: 'notice', text: result.reason ?? t('Terminals aren’t available on this Hermes.') })
        return
      }
      const counts = new Map<string, number>()
      for (const row of result.terminals) counts.set(row.id, (counts.get(row.id) ?? 0) + 1)
      const rows = result.terminals.filter(row => !row.exited && row.root.startsWith('/') && counts.get(row.id) === 1)
      if (!resume) {
        setScreen({ kind: 'list', rows })
        return
      }
      const row = rows.find(candidate => candidate.id === resume.id && candidate.root === resume.root)
      setScreen(row ? { kind: 'terminal', row, status: 'active' } : { kind: 'notice', text: t('That terminal is no longer running.') })
    } catch (error) {
      if (revision !== request.current) return
      const missing = (error as { code?: unknown }).code === 404
      // A failed list read is tried again by itself while connected, as the folder drawer's is.
      if (!missing && !resume) setRetrying(true)
      setScreen({ kind: 'notice', text: missing
        ? t('Update the Conduit plugin on this host to open terminals here.')
        : t('Couldn’t read the terminals: {reason}', { reason: error instanceof Error ? error.message : String(error) }) })
    }
  }, [http, profile])
  useEffect(() => () => {
    reread.current = true
    request.current++
  }, [read])
  useEffect(() => {
    if (!connected) {
      if (screenKind.current !== 'terminal') reread.current = true
      return
    }
    if (!reread.current) return
    reread.current = false
    void read(undefined, true)
  }, [connected, read])
  useEffect(() => {
    if (!retrying || !connected) return
    // A retry reads quietly: a notice or list on screen stays until the answer lands.
    const timer = window.setInterval(() => void read(undefined, true), TERMINALS_RETRY_MS)
    return () => window.clearInterval(timer)
  }, [retrying, connected, read])
  const terminal = screen.kind === 'terminal' ? screen : null
  const terminalID = terminal?.row.id ?? null
  useEffect(() => { setSearching(false) }, [terminalID])
  // The resume screen draws TerminalView without TerminalTabs, so it takes the
  // terminal's own menu actions here: search, and text size, on its terminal.
  useEffect(() => {
    const node = pane.current
    if (!node || !terminalID) return
    const action = (event: Event) => {
      const key = (event as CustomEvent<string>).detail
      if (!TERMINAL_MENU_ACTIONS.has(key)) return
      event.preventDefault()
      if (key === 'search') setSearching(true)
      else if (key === 'text-bigger') setFont(value => clampFont(value + 1))
      else if (key === 'text-smaller') setFont(value => clampFont(value - 1))
      else if (key === 'text-normal') setFont(12.5)
    }
    node.addEventListener('terminal-menu', action)
    return () => node.removeEventListener('terminal-menu', action)
  }, [terminalID])
  const mod = window.conduit.platform === 'darwin' ? '⌘' : 'Ctrl+Shift+'
  // Closing search returns focus to the terminal, as the folder tab bar's does.
  const closeSearch = () => {
    setSearching(false)
    if (terminal) clients.get(terminal.row.id)?.focus()
  }
  // Capture before xterm consumes a shortcut (as the folder tab bar does): search and
  // text size keys, and Escape while searching, never reach the shell as input.
  useEffect(() => {
    const node = page.current
    if (!node || !terminalID) return
    const mac = window.conduit.platform === 'darwin'
    const keys = (event: KeyboardEvent) => {
      if (event.isComposing || event.defaultPrevented) return
      const key = event.key.toLowerCase()
      if (key === 'escape' && searching) {
        event.preventDefault()
        event.stopPropagation()
        setSearching(false)
        clients.get(terminalID)?.focus()
        return
      }
      const modKey = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && event.shiftKey && !event.metaKey
      if (!modKey || event.altKey) return
      if (key === 'f') setSearching(true)
      else if (key === '+' || key === '=') setFont(value => clampFont(value + 1))
      else if (key === '-' || key === '_') setFont(value => clampFont(value - 1))
      else if (key === '0' || event.code === 'Digit0') setFont(12.5)
      else return
      event.preventDefault()
      event.stopPropagation()
    }
    node.addEventListener('keydown', keys, true)
    return () => node.removeEventListener('keydown', keys, true)
  }, [searching, terminalID, clients])
  const terminalStatus = (status: 'disconnected' | 'ended') => setScreen(current =>
    current.kind === 'terminal' && terminal?.row.id === current.row.id ? { ...current, status } : current)

  return (
    <main ref={page} className="bench code-resume-page" aria-label={t('Resume terminal')}>
      <div className="bench-head">
        <button className="secondary small" onClick={onBack}>{backLabel}</button>
        <span className="meta">{hostLabel} · {profile || 'default'}</span>
        <span className="spacer" />
        <button className="secondary small" onClick={() => void read()} disabled={!terminal && (!connected || screen.kind === 'loading')}>
          {terminal ? t('Running terminals') : t('Refresh')}
        </button>
      </div>
      {screen.kind === 'loading' ? <p className="bench-note" role="status">{t('Loading…')}</p> : null}
      {screen.kind === 'notice' ? <p className="bench-note" role="status">{screen.text}</p> : null}
      {screen.kind === 'list' ? (
        <div className="code-resume-list">
          <h2>{t('Resume terminal')}</h2>
          {screen.rows.length ? <ul>{screen.rows.map(row => (
            <li key={row.id}>
              <button className="secondary" disabled={!connected} onClick={() => void read(row)}>
                <Icon name="terminal" />
                <span><strong>{row.title}</strong><small>{row.root}</small></span>
              </button>
            </li>
          ))}</ul> : <p className="meta">{t('No running terminals on this profile.')}</p>}
        </div>
      ) : null}
      {terminal ? (
        <>
          <div className="bench-head">
            <Icon name="terminal" />
            <strong className="bench-title" title={terminal.row.root}>{terminal.row.title} · {terminal.row.root}</strong>
            <span className="spacer" />
            {searching ? (
              <TerminalSearchForm terminal={clients.get(terminal.row.id)} onClose={closeSearch} />
            ) : (
              <>
                <TerminalScrollButtons clients={clients} active={terminal.row.id}
                  exited={terminal.row.exited || terminal.status === 'ended'} connected={id => liveSockets.current.has(id)} />
                <TerminalZoomControls font={font} onChange={value => setFont(clampFont(value))} />
                <button className="terminal-action" aria-label={t('Search')} title={t('Search') + ' · ' + mod + 'F'} onClick={() => setSearching(true)}><Icon name="search" /></button>
              </>
            )}
            {terminal.status === 'disconnected' ? <button className="secondary small" disabled={!connected} onClick={() => void read(terminal.row)}>{t('Reconnect')}</button> : null}
          </div>
          {terminal.status === 'disconnected' ? <p className="bench-note" role="status">{t('Terminal disconnected.')}</p> : null}
          <div className="bench-drawer code-resume-terminal" ref={pane}>
            <TerminalView code row={terminal.row} profile={profile} dashboard={host} shown focused clients={clients} font={font}
              onFocus={() => {}}
              onDisconnected={() => terminalStatus('disconnected')}
              onEnded={() => terminalStatus('ended')}
              onGone={() => setScreen({ kind: 'notice', text: t('That terminal is no longer running.') })}
              onLive={value => { if (value) liveSockets.current.add(terminal.row.id); else liveSockets.current.delete(terminal.row.id) }} />
          </div>
        </>
      ) : null}
    </main>
  )
}
