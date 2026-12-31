import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { t } from '@shared/i18n'
import { baseName } from '../state/workspace'
import { replaceDelimitedCell } from '../state/delimitedTable'
import { DelimitedPreview, type KeptTable } from './DelimitedPreview'
import { HeldButton } from './HeldButton'
import { OverWindow } from './OverWindow'
import { inSelectMenu } from './Select'

type Snapshot = { path: string; profile: string; name: string; text: string; table: KeptTable }
type OpenedSnapshot = Snapshot & { host: string }
type CopyHost = { open: (source: Snapshot) => boolean }
const Context = createContext<CopyHost | null>(null)

export const useLocalCopyHost = () => useContext(Context)

/** A single renderer window's currently displayed copy editor, not a saved draft or account-wide store. */
let leaveGuard: (() => Promise<boolean>) | null = null

/** Called only before an explicit dashboard/account change. A normal chat switch leaves the local window open. */
export function requestLocalCopyLeave(): Promise<boolean> {
  return leaveGuard?.() ?? Promise.resolve(true)
}

/** Mount in the authenticated shell, and key to that shell's identity. Lock, sign-out and host/account replacement
 * unmount it: the source and draft are never stored outside this authenticated window. */
export function LocalCopyHost({ children, host, enabled = true }: { children: ReactNode; host: string; enabled?: boolean }) {
  const [source, setSource] = useState<OpenedSnapshot | null>(null)
  const current = useRef<OpenedSnapshot | null>(null)
  const hostRef = useRef(host)
  hostRef.current = host
  const close = useCallback(() => {
    current.current = null
    setSource(null)
  }, [])
  const api = useMemo<CopyHost>(() => ({
    open(next) {
      if (current.current) return false
      current.current = { ...next, host: hostRef.current }
      setSource(current.current)
      return true
    }
  }), [])
  return <Context.Provider value={enabled ? api : null}>
    {children}
    {enabled && source && <LocalCopyEditor source={source} onClose={close} />}
  </Context.Provider>
}

function LocalCopyEditor({ source, onClose }: { source: OpenedSnapshot; onClose: () => void }) {
  const { path, profile, name, text, host, table } = source
  const [draft, setDraft] = useState(text)
  const draftRef = useRef(text)
  const saved = useRef(text)
  const [saving, setSaving] = useState(false)
  const pendingSave = useRef(false)
  const [confirm, setConfirm] = useState(false)
  /** A close or dashboard switch asked the user. Never queue another switch while this one waits. */
  const decision = useRef<((leave: boolean) => void) | null>(null)
  const [note, setNote] = useState<{ text: string; error?: boolean } | null>(null)
  const alive = useRef(true)
  const closing = useRef(false)
  const panel = useRef<HTMLDivElement>(null)
  const wasConfirming = useRef(false)
  useLayoutEffect(() => {
    if (confirm) panel.current?.querySelector<HTMLButtonElement>('[data-keep-copy]')?.focus({ preventScroll: true })
    else if (wasConfirming.current) (panel.current?.querySelector<HTMLElement>('.dt-edit-field textarea') ?? panel.current?.querySelector<HTMLElement>('[data-done-copy]'))?.focus({ preventScroll: true })
    wasConfirming.current = confirm
  }, [confirm])
  const dirty = () => draftRef.current !== saved.current
  const resolve = (leave: boolean) => {
    const waiting = decision.current
    if (!waiting || closing.current) return
    decision.current = null
    setConfirm(false)
    if (leave) { closing.current = true; onClose() }
    waiting?.(leave)
  }
  const requestLeave = () => {
    if (closing.current || pendingSave.current || decision.current) return Promise.resolve(false)
    if (!dirty()) {
      closing.current = true
      onClose()
      return Promise.resolve(true)
    }
    return new Promise<boolean>(answer => {
      decision.current = answer
      setConfirm(true)
    })
  }
  const leaveCurrent = useRef(requestLeave)
  leaveCurrent.current = requestLeave
  useLayoutEffect(() => {
    alive.current = true
    const guard = () => leaveCurrent.current()
    leaveGuard = guard
    const stop = window.conduit.onReviewLocalCopy(() => {
      if (dirty()) void guard()
    })
    return () => {
      alive.current = false
      stop()
      if (dirty()) window.conduit.setLocalCopyDirty(false)
      if (leaveGuard === guard) leaveGuard = null
      // A lock or sign-out superseded this explicit leave; do not act on a later answer.
      const waiting = decision.current
      decision.current = null
      waiting?.(false)
    }
  }, [])
  const editCell = (row: number, column: number, value: string) => {
    if (closing.current || pendingSave.current || decision.current) return
    const previous = draftRef.current
    const next = replaceDelimitedCell(path, previous, row, column, value)
    if (next === null) {
      setNote({ text: t('This value cannot be stored in this table. The draft is unchanged.'), error: true })
      return
    }
    // Acknowledge the first change before accepting it. No IPC per keystroke.
    const changed = next !== saved.current
    if (changed !== dirty() && !window.conduit.setLocalCopyDirty(changed)) {
      setNote({ text: t('This value cannot be stored in this table. The draft is unchanged.'), error: true })
      return
    }
    draftRef.current = next
    setDraft(next)
    setNote(null)
  }
  const save = async () => {
    if (closing.current || pendingSave.current || !dirty()) return
    const snapshot = draftRef.current
    pendingSave.current = true
    setSaving(true)
    setNote(null)
    try {
      const filename = baseName(path).replace(/(\.(?:csv|tsv))$/i, '-edited$1')
      const bytes = new TextEncoder().encode(snapshot)
      const wrote = await window.conduit.saveBytes(filename, bytes.buffer as ArrayBuffer)
      if (!alive.current || !wrote) return
      window.conduit.setLocalCopyDirty(false)
      saved.current = snapshot
      if (decision.current) resolve(true)
      else setNote({ text: t('Edited copy saved on this computer.') })
    } catch {
      if (alive.current) setNote({ text: t("Couldn't save the file. Try again."), error: true })
    } finally {
      pendingSave.current = false
      if (alive.current) setSaving(false)
    }
  }
  return <OverWindow>
    <div ref={panel} data-local-copy-editor className="page-full file-viewer assistant" role="dialog" aria-modal="true" aria-label={name} tabIndex={-1}
      onKeyDown={event => {
        if (event.key !== 'Escape' || inSelectMenu(event.nativeEvent)) return
        event.preventDefault()
        event.stopPropagation()
        if (pendingSave.current) return
        if (decision.current) resolve(false)
        else void requestLeave()
      }}>
      <div className="page-full-head">
        <span className="page-preview-name" title={path + ' · ' + profile + ' · ' + host}>{name}</span>
        {confirm ? (
          <>
            <HeldButton data-keep-copy className="secondary" held={saving} onClick={() => { if (!pendingSave.current) resolve(false) }}>{t('Keep editing')}</HeldButton>
            <HeldButton className="secondary" held={saving} onClick={() => { if (!pendingSave.current) resolve(true) }}>{t('Discard changes')}</HeldButton>
          </>
        ) : null}
        <HeldButton className="primary" held={saving || !dirty()} onClick={() => void save()}>
          {saving ? t('Saving…') : t('Save edited copy…')}
        </HeldButton>
        {!confirm ? <HeldButton data-done-copy className="secondary" held={saving} onClick={() => void requestLeave()}>{t('Done')}</HeldButton> : null}
      </div>
      <p className="meta file-viewer-note">{host} · {t('Profile')}: {profile}</p>
      <p className="meta file-viewer-note">{t('Local copy only. The host file is not saved. Other spreadsheet apps may interpret formula-like values.')} {t('Save before quitting or locking this app.')}</p>
      {confirm ? <p className="meta file-viewer-note" role="alert">{t('You have unsaved changes to this copy. Save, discard or keep editing.')}</p> : null}
      {note ? <p className="meta file-viewer-note" role={note.error ? 'alert' : 'status'}>{note.text}</p> : null}
      <DelimitedPreview path={path} text={draft} kept={table} copyEditing={{ onChange: editCell, saving: saving || confirm }}>
        <pre className="ws-code file-viewer-text" role="region" aria-label={name} tabIndex={0}>{draft}</pre>
      </DelimitedPreview>
    </div>
  </OverWindow>
}
