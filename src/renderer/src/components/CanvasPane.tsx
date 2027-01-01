import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { t } from '@shared/i18n'
import Runtime, { type CanvasView, type CanvasTarget, type CanvasTool } from '../canvas/runtime'
import { canvasLink, CanvasWorkspace, CANVAS_CAPABILITY, INK_SETTLE_MS, type CanvasSummary, type CanvasNode } from '../state/conduitCanvas'
import { onPluginMayHaveChanged, pluginServes } from '../state/turnSurface'
import { Icon } from './icons'
import { HeldButton } from './HeldButton'
import '../styles/canvas.css'

interface Scope {
  host: string
  profile?: string
  connected: boolean
  liveId?: string | null
  running: boolean
  turnsDone: number
  id: string | null
  chatKey?: string
  draft?: number
  ensure: () => Promise<string>
}

/** Keep the draft's instance when its first action creates the stored session. */
export function useCanvas(scope: Scope) {
  const ref = useRef<{ chatKey?: string; draft?: number; workspace: CanvasWorkspace } | null>(null)
  const call = useRef<typeof ref.current>(null)
  const drafts = useRef(new Set<NonNullable<typeof ref.current>>())
  const matches = (item: typeof ref.current) => item && item.workspace.host === scope.host &&
    item.workspace.profile === scope.profile && (scope.id
      ? item.workspace.sessionId === scope.id || (!item.workspace.sessionId && !!scope.chatKey && item.chatKey === scope.chatKey)
      : item.draft === scope.draft && (item.draft !== undefined || !item.workspace.sessionId))
  if (ref.current?.workspace.inCall) call.current = ref.current
  if (!call.current?.workspace.inCall) call.current = null
  if (!matches(ref.current)) {
    // Unmount flushes pending strokes. If the network fails, keep this
    // workspace reachable on return, including when no call is running.
    if (ref.current) drafts.current.add(ref.current)
    for (const entry of drafts.current) {
      const { ink, savingInk } = entry.workspace.state.get()
      if (!ink?.length && !savingInk?.length) drafts.current.delete(entry)
    }
    ref.current = matches(call.current) ? call.current : Array.from(drafts.current).find(matches) ??
      { chatKey: scope.chatKey, draft: scope.draft, workspace: new CanvasWorkspace(scope.host, scope.profile, scope.id, scope.ensure) }
  }
  const workspace = ref.current!.workspace
  useEffect(() => {
    if (scope.id) workspace.claimSession(scope.id)
  }, [scope.id, workspace])
  workspace.ensureSession = async () => {
    if (ref.current?.workspace !== workspace) throw new Error('Return to the call chat before starting a canvas.')
    return scope.ensure()
  }
  const open = useSyncExternalStore(cb => workspace.state.listen(cb), () => workspace.state.get().open)
  const [available, setAvailable] = useState<CanvasWorkspace>()
  useEffect(() => {
    if (!scope.connected) return
    let alive = true
    const check = async () => {
      const [enabled, handoff, drawing, sceneInk] = await Promise.all([
        pluginServes(CANVAS_CAPABILITY, scope.host), pluginServes('canvas-handoff-v1', scope.host),
        pluginServes('canvas-drawing-v1', scope.host), pluginServes('canvas-ink-scene-v1', scope.host)
      ])
      if (!alive) return
      workspace.supported = enabled
      workspace.handoff = handoff
      workspace.drawing = drawing
      workspace.sceneInk = sceneInk
      setAvailable(enabled ? workspace : undefined)
    }
    void check()
    const stop = onPluginMayHaveChanged(() => void check())
    return () => { alive = false; stop() }
  }, [workspace, scope.connected, scope.host])
  useEffect(() => {
    if (!scope.connected || !scope.id || workspace !== available || !workspace.handoff) return
    const abort = new AbortController()
    let reading = false
    let pending = false
    const check = async () => {
      if (reading) { pending = true; return }
      reading = true
      try { await workspace.presentation(abort.signal) }
      catch { /* A reconnect or the next tool step checks again. */ }
      finally {
        reading = false
        if (pending && !abort.signal.aborted) { pending = false; void check() }
      }
    }
    let blocked = false
    const idle = workspace.state.subscribe(state => {
      const wait = !!(state.ink?.length || state.savingInk?.length || state.busy)
      if (blocked && !wait) void check()
      blocked = wait
    })
    void check()
    // The active chat gets the pane on tool completion, even before the
    // assistant replies. A resync also covers older hosts and background turns.
    const stop = window.conduit.onEvent(event => {
      if (event.type !== 'tool.complete' || !event.session_id || event.session_id !== scope.liveId) return
      const payload = event.payload as { name?: string; tool_name?: string }
      if ((payload?.name || payload?.tool_name) === 'conduit_canvas') void check()
    })
    const timer = scope.running ? window.setInterval(check, 2000) : undefined
    return () => { idle(); stop(); abort.abort(); window.clearInterval(timer) }
  }, [scope.connected, scope.id, scope.liveId, scope.running, scope.turnsDone, workspace, available])
  const button = scope.connected && available === workspace
    ? { label: open ? t('Hide Canvas') : t('Show Canvas'), on: open, onClick: () => workspace.toggle() }
    : undefined
  return { workspace, button, open }
}

const swatches = ['#181C24', '#475569', '#F8FAFC', '#BFDBFE', '#99F6E4', '#FDE68A', '#FECDD3', '#DDD6FE',
  '#1E3A8A', '#115E59', '#854D0E', '#881337', '#4C1D95', '#3B82F6', '#14B8A6', '#22C55E',
  '#F59E0B', '#FB7185', '#C084FC', '#67E8F9']

type Paint = 'fill' | 'stroke' | 'color'

/** Wait for actual removal. StrictMode also detaches refs during setup,
 * and a late save must leave focus alone if the user moved on. */
function restoreStageOnClose(sheet: HTMLElement | null) {
  if (!sheet) return
  return () => {
    if (!sheet.contains(document.activeElement)) return
    const stage = sheet.closest('.canvas-pane')?.querySelector<HTMLElement>('.canvas-stage')
    queueMicrotask(() => {
      if (!sheet.isConnected && stage?.isConnected && document.activeElement === document.body) {
        stage.focus({ preventScroll: true })
      }
    })
  }
}

function NodeTools({ saveLink, onMessage, node, busy, paint, remove, clear, ask, running, count, multiple, toggleMultiple, edge }: {
  count: number
  multiple: boolean
  edge: boolean
  toggleMultiple: () => void
  ask: (enrich: boolean) => void
  running: boolean
  node: CanvasNode
  busy: boolean
  saveLink: (value: string) => Promise<boolean>
  onMessage: (id: number) => void
  paint: (field: Paint, value: string | null) => void
  remove: () => void
  clear: () => void
}) {
  const [editingLink, editLink] = useState<string>()
  const link = canvasLink(node.info?.link ?? '')
  const [field, setField] = useState<Paint>()
  const [custom, setCustom] = useState('')
  const colors = Runtime.nodeColors(node)
  const fields: Paint[] = node.shape === 'text' ? ['color']
    : ['line', 'path'].includes(node.shape ?? '') ? ['stroke'] : ['fill', 'stroke']
  const names = { fill: t('Fill'), stroke: fields.length === 1 ? t('Line') : t('Border'), color: t('Text') }
  const value = (key: Paint) => key === 'color' ? colors.text : colors[key]
  const apply = (color: string | null) => {
    if (field) paint(field, color)
    setField(undefined)
  }
  return <div className="canvas-selection" role="group" aria-label={t('Selected element')} onKeyDown={event => {
    if (event.key === 'Escape' && editingLink !== undefined) {
      event.stopPropagation()
      editLink(undefined)
    }
    if (event.key === 'Escape' && field) {
      event.stopPropagation()
      setField(undefined)
    }
  }}>
    <div className="canvas-selection-tools">
      {!edge && <button className="canvas-action" aria-pressed={multiple} onClick={toggleMultiple}>
        <Icon name="plus" />{t('Select more')} {count > 1 && <strong>{count}</strong>}
      </button>}
      {!edge && count === 1 && <>
        {link?.web && <a className="canvas-action canvas-source" href={link.web.href} title={link.web.href}
          target="_blank" rel="noopener noreferrer"><Icon name="link" />{link.web.host}</a>}
        {link?.message && <button className="canvas-action" onClick={() => onMessage(link.message!)}>
          <Icon name="link" />{t('Message')} #{link.message}</button>}
        <button className="canvas-action" aria-expanded={editingLink !== undefined} onClick={() => {
          setField(undefined)
          editLink(editingLink === undefined ? node.info?.link ?? '' : undefined)
        }}><Icon name="link" />{t('Link')}</button>
      </>}
      {count === 1 && fields.map(key => <button key={key} className="canvas-action" aria-expanded={key === field}
        onClick={() => {
          editLink(undefined)
          setCustom(value(key))
          setField(key === field ? undefined : key)
        }}>
        <span className="canvas-chip" style={{ backgroundColor: value(key) }} />{names[key]}
      </button>)}
      <button className="canvas-action" disabled={busy || running} title={count === 1 ? t('Ask Hermes to explain this element in chat') : t('Explain')}
        onClick={() => ask(false)}><Icon name="info" />{t('Explain')}</button>
      <button className="canvas-action" disabled={busy || running} title={count === 1 ? t('Ask Hermes to add detail to this element only') : t('Enrich')}
        onClick={() => ask(true)}><Icon name="sparkles" />{t('Enrich')}</button>
      {count === 1 && <button className="canvas-action canvas-delete" title={t('Delete selected element (Backspace or Delete)')}
        disabled={busy} onClick={remove}><Icon name="trash" />{t('Delete')}</button>}
      <button className="canvas-action" title={t('Deselect')} aria-label={t('Deselect')} onClick={clear}><Icon name="close" /></button>
    </div>
    {!edge && count === 1 && editingLink !== undefined && <form ref={restoreStageOnClose} className="canvas-link" onSubmit={async event => {
      event.preventDefault()
      const value = editingLink.trim()
      if (!busy && (!value || canvasLink(value)) && await saveLink(value)) editLink(undefined)
    }}>
      <input autoFocus type="text" spellCheck={false} aria-label={t('Link')} placeholder="https://…  /  #123" maxLength={2048}
        value={editingLink} onChange={event => editLink(event.target.value)}
        aria-invalid={!!editingLink.trim() && !canvasLink(editingLink.trim())} />
      <HeldButton className="canvas-save" type="submit" held={busy || (!!editingLink.trim() && !canvasLink(editingLink.trim()))}>{t('Save')}</HeldButton>
      <button className="canvas-action" type="button" onClick={() => editLink(undefined)}>{t('Cancel')}</button>
    </form>}
    {count === 1 && !field && node.info?.note && <div className="canvas-detail">{node.info.note}</div>}
    {count === 1 && field && <div ref={restoreStageOnClose} className="canvas-paint">
      <div className="canvas-palette">
        {swatches.map(color => <button key={color} className="canvas-swatch" title={color} aria-label={names[field] + ' ' + color}
          disabled={busy} aria-pressed={value(field).toUpperCase() === color} onClick={() => apply(color)}>
          <span style={{ backgroundColor: color }} />
        </button>)}
      </div>
      <form onSubmit={event => {
        event.preventDefault()
        if (/^#[0-9a-f]{6}$/i.test(custom) && !busy) apply(custom)
      }}>
        <input type="color" aria-label={t('Custom color')} value={/^#[0-9a-f]{6}$/i.test(custom) ? custom : '#000000'}
          onChange={event => setCustom(event.target.value)} />
        <input type="text" aria-label={t('Hex color')} value={custom} maxLength={7} spellCheck={false}
          onChange={event => setCustom(event.target.value)} />
        <button type="submit" className="canvas-save" disabled={busy || !/^#[0-9a-f]{6}$/i.test(custom)}>{t('Apply')}</button>
        <button type="button" className="canvas-action" disabled={busy} onClick={() => apply(null)}>{t('Reset')}</button>
      </form>
    </div>}
  </div>
}

type PaneMode = 'save' | 'new' | 'open' | 'history'

export function CanvasPane({ workspace, onAsk, running, onMessage }: {
  workspace: CanvasWorkspace
  onMessage: (message: number) => void
  onAsk: (text: string) => Promise<boolean>
  running: boolean
}) {
  const state = useSyncExternalStore(cb => workspace.state.listen(cb), () => workspace.state.get())
  const { doc, busy, note, actor } = state
  const [dismissed, setDismissed] = useState<string>()
  const error = (state.error !== dismissed || state.ink?.length ? state.error : undefined) || state.syncError
  useEffect(() => {
    setDismissed(undefined)
    if (!state.error || state.ink?.length) return
    const timer = setTimeout(() => setDismissed(state.error), 4000)
    return () => clearTimeout(timer)
  }, [state.error, state.ink])
  const picker = useRef<HTMLInputElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const controller = useRef<ReturnType<typeof Runtime.mount>>(null)
  const [tool, setTool] = useState<CanvasTool>('select')
  const draw = tool === 'draw'
  const [selection, setSelection] = useState<string[]>([])
  const selected = selection.at(-1)
  const [multiple, setMultiple] = useState(false)
  const [editGoal, setEditGoal] = useState<string>()
  const [target, setTarget] = useState<CanvasTarget | null>(null)
  const edge = doc?.edges.find(e => e.id === selected)
  const node: CanvasNode | undefined = doc?.nodes.find(n => n.id === selected) ??
    (edge && { ...edge, label: edge.label || edge.from + ' → ' + edge.to, shape: 'line' })
  const portrait = doc?.layout === 'TB' && selection.length === 1 && !edge && selected?.startsWith('p-') ? selected : undefined
  const [asking, setAsking] = useState(false)
  const [sendFailed, setSendFailed] = useState(false)
  async function ask(enrich: boolean, goal?: string) {
    if (!doc || !node || asking || running) return
    if (enrich && !edge && goal === undefined) { setEditGoal(''); return }
    const target = (edge ? 'connection ' : selection.length > 1 ? 'elements ' : 'element ') + selection.join(', ') + ' on canvas ' + doc.id
    const change = edge ? 'Use connect with its existing ID and endpoints to clarify its label.' :
      'Use one atomic commit with patch_info for each selected ID. Keep existing details, appearance and positions. ' +
        (goal?.trim() ? 'Requested enrichment: ' + goal.trim() + '. If sources are requested, verify them and give links in chat. Put only the requested value in each info.note, without links.' :
          'Add a concise note to each.')
    const text = enrich
      ? 'Enrich only ' + target + '. Read it with conduit_canvas, then commit against the current base_rev. ' +
        change + ' Use only supported facts. If uncertain, ask me first.'
      : 'Explain ' + target + ' and how it fits into this diagram. Read it with conduit_canvas. Leave the diagram unchanged.'
    setAsking(true)
    try {
      const sent = await onAsk(text)
      setSendFailed(!sent)
      if (sent) setEditGoal(undefined)
    }
    catch { setSendFailed(true) }
    finally { setAsking(false) }
  }
  const pointed = target?.kind === 'edge' ? doc?.edges.find(e => e.id === target.id) : doc?.nodes.find(n => n.id === target?.id)
  const pick = (next: CanvasTool) => {
    if (draw) workspace.flushInk()
    setTool(next)
    stage.current?.focus({ preventScroll: true })
  }
  const clear = () => {
    controller.current?.clearTarget()
    stage.current?.focus({ preventScroll: true })
  }
  const [mode, setMode] = useState<PaneMode>()
  const [list, setList] = useState<CanvasSummary[]>()
  const [listError, setListError] = useState(false)
  const [title, setTitle] = useState('')
  const [name, setName] = useState('')
  const trigger = useRef<HTMLButtonElement | null>(null)
  const focus = useRef<HTMLInputElement>(null)
  const id = doc?.id
  const close = () => {
    workspace.close()
    document.querySelector<HTMLButtonElement>('[data-canvas-toggle]')?.focus()
  }
  function cancel() {
    setMode(undefined)
    trigger.current?.focus()
  }
  function show(next: PaneMode, button: HTMLButtonElement) {
    if (mode === next) return cancel()
    trigger.current = button
    setTitle(next === 'save' ? doc?.title ?? '' : '')
    setName('Revision ' + doc?.rev)
    setMode(next)
  }

  useEffect(() => {
    if (mode === 'save' || mode === 'new') focus.current?.select()
    if (mode !== 'open') return
    let alive = true
    setList(undefined)
    setListError(false)
    void workspace.list().then(rows => { if (alive) setList(rows) }, () => { if (alive) setListError(true) })
    return () => { alive = false }
  }, [mode, workspace])

  useEffect(() => {
    setMode(undefined)
    setTitle('')
    setName('')
    if (!stage.current || !id) return
    setSelection([])
    setMultiple(false)
    setEditGoal(undefined)
    setTarget(null)
    const el = stage.current
    const instance = crypto.randomUUID()
    let last: CanvasView | undefined
    const report = () => {
      if (!last) return
      if (document.hidden) return workspace.observe(id, instance)
      const above = el.closest('.chats-section, .chat-window-page')?.querySelector(':scope > .panel-height')
      workspace.observe(id, instance, { ...last, placement: above ? 'above' : 'right' })
    }
    const ctrl = Runtime.mount(el, {
      onView: view => { last = view; report() },
      onStrokeStart: () => workspace.startStroke(),
      onStroke: (points, width) => { if (workspace.state.get().doc?.id === id) workspace.stroke(points, width) },
      onSelect: (key, keys) => {
        setSelection(keys)
        if (!key) setMultiple(false)
        setEditGoal(undefined)
        setSendFailed(false)
      },
      onLaser: setTarget,
      onRemove: (key, rev) => {
        const state = workspace.state.get()
        if (state.busy || state.doc?.id !== id || ![...state.doc.nodes, ...state.doc.edges].some(n => n.id === key)) return
        el.focus({ preventScroll: true })
        void workspace.act({ action: 'commit', canvas_id: id, base_rev: rev, ops: [{ op: 'remove', id: key }] })
      },
      onPin: async (key, x, y, rev) => {
        const result = await workspace.act({ action: 'commit', canvas_id: id, base_rev: rev,
          ops: [{ op: 'pin', id: key, pin: { x, y } }] })
        const latest = workspace.state.get().doc
        if (result.status !== 'ok' && latest?.id === id && controller.current === ctrl) {
          const view = await workspace.forDisplay(latest).catch(() => latest)
          if (controller.current === ctrl && workspace.state.get().doc === latest) ctrl.update(view)
        }
      }
    })
    controller.current = ctrl
    const abort = new AbortController()
    const heartbeat = window.setInterval(report, 60000)
    document.addEventListener('visibilitychange', report)
    const timer = window.setInterval(() => void workspace.poll(abort.signal), 1200)
    return () => {
      abort.abort()
      window.clearInterval(timer)
      window.clearInterval(heartbeat)
      document.removeEventListener('visibilitychange', report)
      workspace.observe(id, instance)
      workspace.setTidy(false)
      workspace.flushInk()
      ctrl.destroy()
      controller.current = null
    }
  }, [workspace, id])

  useEffect(() => { controller.current?.setTool(tool) }, [tool, id, workspace])

  useEffect(() => {
    if (!doc) return
    let active = true
    const ctrl = controller.current
    const pending = [...(state.savingInk ?? []), ...(state.ink ?? [])]
    const preview = pending.length ? { ...doc, nodes: [...doc.nodes, ...pending.filter(n => !doc.nodes.some(saved => saved.id === n.id))] } : doc
    void workspace.forDisplay(preview).then(view => {
      if (active) ctrl?.update(view)
    }, () => {
      if (active) ctrl?.update(doc)
    })
    return () => { active = false }
  }, [doc, workspace, state.ink, state.savingInk])

  async function run(action: string, args: Record<string, unknown>) {
    const result = await workspace.act({ action, ...(action !== 'open' ? { canvas_id: id } : {}), ...args })
    if (result.status === 'ok') cancel()
  }

  return (
    <aside className="ws-panel canvas-pane" aria-label={t('Canvas')} onKeyDown={event => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        if (editGoal !== undefined) setEditGoal(undefined)
        else if (mode) cancel()
        else if (state.review) void workspace.reviewInk(false)
        else if (node || target) clear()
        else if (tool !== 'select') pick('select')
        else close()
      }
    }}>
      <div className="canvas-bar">
        <Icon name="canvas" />
        <strong title={doc?.title}>{doc?.title || t('Canvas')}</strong>
        <button className="canvas-action" aria-label={t('New canvas')} title={t('New canvas')} onClick={e => show('new', e.currentTarget)}><Icon name="plus" />{t('New')}</button>
        <button className="canvas-action" onClick={e => show('open', e.currentTarget)}><Icon name="folder" />{t('Open')}</button>
        <button className="canvas-save" disabled={!doc} onClick={e => show('save', e.currentTarget)}><Icon name="canvasSave" />{t('Save')}</button>
        <button className="canvas-action" title={t('Close Canvas')} aria-label={t('Close Canvas')} onClick={close}><Icon name="close" /></button>
      </div>
      {mode === 'new' || mode === 'save' ? (
        <form className="canvas-sheet" onSubmit={e => {
          e.preventDefault()
          if (title.trim() && (mode === 'new' || name.trim())) void run(mode === 'new' ? 'open' : 'snapshot', { title: title.trim(), snapshot_name: name.trim() })
        }}>
          <label>{t('Canvas name')}<input ref={focus} required maxLength={120} value={title} onChange={e => setTitle(e.target.value)} /></label>
          {mode === 'save' && <label>{t('Snapshot name')}<input required maxLength={64} value={name} onChange={e => setName(e.target.value)} /></label>}
          {mode === 'save' && doc?.snapshots.some(s => s.name === name.trim()) && <small>{t('This replaces the named snapshot.')}</small>}
          <div><button className="canvas-action" type="button" onClick={cancel}>{t('Cancel')}</button>
          <button className="canvas-save" type="submit" disabled={busy || !title.trim() || (mode === 'save' && !name.trim())}>
            {mode === 'new' ? t('Create canvas') : t('Save snapshot')}
          </button></div>
        </form>
      ) : mode === 'open' ? (
        <div className="canvas-sheet">
          <strong>{t('Canvases on this profile')}</strong>
          {listError ? <span role="alert">{t('Could not load saved canvases.')}</span> : !list ? t('Loading…') : !list.length ? t('No saved canvases yet.') :
            list.map(row => <button className="canvas-action" key={row.id} onClick={() => void run('open', { canvas_id: row.id })}>
              <span>{row.title}</span><small>{row.node_count} {t('nodes')} · r{row.rev}</small>
            </button>)}
        </div>
      ) : mode === 'history' && doc ? (
        <div className="canvas-sheet">
          <strong>{t('Restore a snapshot')}</strong>
          {doc.snapshots.length ? [...doc.snapshots].reverse().map(s => <button className="canvas-action" key={s.name} onClick={() => void run('restore', { snapshot_name: s.name })}>
            <span>{s.name}</span><small>r{s.rev}</small>
          </button>) : t('Choose Save to create a named snapshot.')}
        </div>
      ) : null}
      {doc && <div className="canvas-tools">
        <div className="canvas-modes" role="group" aria-label={t('Canvas tools')}>
          <button className="canvas-action" title={t('Use [ and ] to select a box and Shift + arrows to move it. Drag empty space to pan.')}
            aria-pressed={tool === 'select'} onClick={() => pick('select')}><Icon name="canvasPointer" />{t('Select')}</button>
          {workspace.drawing && <>
            <button className="canvas-action" aria-pressed={draw}
              onClick={() => pick(draw ? 'select' : 'draw')}><Icon name="canvasPen" />{t('Draw')}</button>
            <button className="canvas-action canvas-laser" aria-pressed={tool === 'laser'} title={t('Point at a box or connection for Hermes')}
              onClick={() => pick(tool === 'laser' ? 'select' : 'laser')}><Icon name="canvasLaser" />{t('Laser')}</button>
            <input hidden ref={picker} type="file" aria-label={portrait ? t('Portrait') : t('Insert image')}
              accept="image/png,image/jpeg,image/webp" onChange={event => {
                const file = event.target.files?.[0]
                if (file) void workspace.insertImage(file, portrait)
                event.target.value = ''
              }} />
            <button className="canvas-action" title={portrait ? t('Portrait') : t('Insert image')} onClick={() => picker.current?.click()}><Icon name="image" />{portrait ? t('Portrait') : t('Image')}</button>
          </>}
        </div>
        <div className="canvas-modes" role="group" aria-label={t('Edit history')}>
          <button className="canvas-action" disabled={!doc.can_undo} onClick={() => void workspace.act({ action: 'undo' })}><Icon name="undo" />{t('Undo')}</button>
          <button className="canvas-action canvas-redo" disabled={!doc.can_redo} onClick={() => void workspace.act({ action: 'redo' })}><Icon name="undo" />{t('Redo')}</button>
          <button className="canvas-action" onClick={e => show('history', e.currentTarget)}><Icon name="clock" />{t('History')}</button>
        </div>
        <div className="canvas-modes" role="group" aria-label={t('View and export')}>
          <button className="canvas-action" title={t('Fit diagram to pane')} onClick={() => controller.current?.applyCamera({ mode: 'fit' })}><Icon name="canvasFit" />{t('Fit')}</button>
          <button className="canvas-action" title={t('Save PNG on host')} onClick={() => void workspace.act({ action: 'export', export_as: 'png' })}><Icon name="canvasExport" />PNG</button>
        </div>
      </div>}
      {doc && draw && workspace.drawing && <div className="canvas-tools canvas-pen">
        <span>{t('Autosave after 5s idle')}</span>
        {workspace.sceneInk && <button className="canvas-action" disabled={!!(busy || state.recognizing || state.review ||
          state.ink?.length || state.savingInk?.length || !workspace.savedInk.length)}
          title={t('Review a cleanup of the last 64 saved strokes, including earlier batches')}
          onClick={() => void workspace.tidyInk()}><Icon name="canvasPen" />{t('Tidy ink')}</button>}
        <button className="canvas-action" aria-pressed={!!state.tidy}
          title={t('Let the profile vision model replace each clear sketch with a shape or text. Undo restores ink.')}
          onClick={() => workspace.setTidy(!state.tidy)}><Icon name="sparkles" />{t('Auto-tidy')} {state.tidy ? t('On') : t('Off')}</button>
      </div>}
      {!mode && state.review && <div ref={restoreStageOnClose} className="canvas-sheet canvas-review" role="region" aria-label={t('Review ink')}>
        <strong>{t('Review ink')}</strong>
        <span>{state.review.plan.summary.join(' · ')}</span>
        {!!state.review.plan.retained && <small>{t('Strokes left unchanged')} · {state.review.plan.retained}</small>}
        <div>
          <button className="canvas-action" onClick={() => void workspace.reviewInk(false)}>{t('Keep ink')}</button>
          <button className="canvas-save" disabled={busy} onClick={() => void workspace.reviewInk(true)}>{t('Apply changes')}</button>
        </div>
      </div>}
      <div className="canvas-board">
        {state.settling && <div aria-hidden="true" className="canvas-countdown" style={{ animationDuration: INK_SETTLE_MS + 'ms' }} key={state.settling} />}
        <div className="canvas-stage" aria-keyshortcuts="[ ] Shift+ArrowUp Shift+ArrowDown Shift+ArrowLeft Shift+ArrowRight" ref={stage} />
        {doc && node && tool === 'select' && !mode && editGoal !== undefined &&
          <form ref={restoreStageOnClose} className="canvas-selection canvas-enrich" onSubmit={e => { e.preventDefault(); void ask(true, editGoal) }}>
            <label>{t('What should Hermes add?')}
              <input autoFocus maxLength={600} value={editGoal} onChange={e => setEditGoal(e.target.value)} />
            </label>
            <small>{selection.map(id => doc.nodes.find(n => n.id === id)?.label || id).join(' · ')}</small>
            <div className="canvas-selection-tools">
              <button type="button" className="canvas-action" onClick={() => setEditGoal(undefined)}>{t('Cancel')}</button>
              <HeldButton type="submit" held={!!busy || running || asking} className="canvas-save"><Icon name="sparkles" />{t('Enrich')} ({selection.length})</HeldButton>
            </div>
          </form>}
        {doc && node && tool === 'select' && !mode && editGoal === undefined && <NodeTools key={doc.id + ':' + node.id} onMessage={onMessage}
          saveLink={async link => (await workspace.act({ action: 'commit', canvas_id: doc.id, base_rev: doc.rev,
            ops: [{ op: 'patch_info', id: node.id, info: { link } }] })).status === 'ok'}
          count={selection.length} multiple={multiple} edge={!!edge} toggleMultiple={() => {
            controller.current?.setMultiple(!multiple)
            setMultiple(!multiple)
          }} node={node} busy={!!busy} running={running || asking} ask={ask}
          clear={clear} remove={() => controller.current?.removeSelection()} paint={(key, value) => {
            stage.current?.focus({ preventScroll: true })
            void workspace.act({ action: 'commit', canvas_id: doc.id, base_rev: doc.rev,
              ops: [{ op: 'style', id: node.id, style: { [key]: value } }] })
          }} />}
        {doc && !draw && !state.ink?.length && !state.savingInk?.length && !doc.nodes.length && !doc.groups.length && <div className="canvas-empty">
          <Icon name="canvas" /><strong>{t('Start a diagram')}</strong>
          <span>{t('Ask Hermes in chat or Local Live to draw here, or open a saved canvas.')}</span>
        </div>}
      </div>
      <div className="canvas-footer">
        {doc && <span className={'canvas-author ' + actor}>{actor === 'live' ? t('Voice') : actor === 'hermes' ? 'Hermes' : t('Canvas')} · r{doc.rev}</span>}
        {error && state.ink?.length ? <button className="canvas-action" onClick={() => workspace.flushInk()}>{t('Retry save')}</button> : null}
        {error || sendFailed ? <span role="alert">{error || t('Could not send to Hermes. Try again.')}</span> : tool === 'laser' ?
          <span className="canvas-pointed" role="status">
            {pointed ? <>{t('Pointing at')} {pointed.label || pointed.id}
              <button className="canvas-action" onClick={clear}>{t('Clear')}</button></> :
              t('Click a box or path to highlight it for Hermes')}
          </span> : node ? <span className="canvas-selected-name" role="status">{t('Selected')} · {selection.length > 1 ? selection.length : node.label || node.shape || node.id}</span> :
          <span role="status">{state.settling ? t('Saving shortly…') : state.recognizing ? t('Tidying sketch…') : busy ? t('Working…') : note || t('Changes saved automatically')}</span>}
      </div>
    </aside>
  )
}
