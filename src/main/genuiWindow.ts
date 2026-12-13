import { BaseWindow, WebContentsView, nativeTheme, session, type Session, type BrowserWindow, type WebContents, type WebFrameMain } from 'electron'
import { randomUUID } from 'node:crypto'
import type { Connection } from './connection'
import type { GenuiOpenRequest } from '../shared/ipc'
import { type GenuiPageResponse } from './genuiPageResponse'
import { createImageAdmission, type ImageAdmission } from './genuiImageAdmission.mjs'
import { genuiPresentation, genuiWindowPolicy } from './genuiPresentation'
import { GENUI_INLINE_LEASE_MS, genuiInlineBounds, genuiInlineHeight } from '../shared/genuiInline'
import { historyReferencesBoard } from './genuiOwner'
import { prepareGenuiChat, genuiChatReceipt, type GenuiChatResult } from './genuiActionPolicy'

type InsertDraft = (text: string, current: () => boolean) => Promise<GenuiChatResult>
type ConfirmDraft = (text: string) => Promise<boolean>
interface InlineOptions { parent: BrowserWindow; height: (height: number) => void; closed: () => void }

export const GENUI_SCHEME = 'conduit-genui'
export const GENUI_SCHEME_PRIVILEGES: Electron.CustomScheme = { scheme: GENUI_SCHEME, privileges: { standard: true, secure: true } }
let isolated: Promise<Session> | undefined
const boardSessions = new WeakSet<Session>()
// Electron has no public session-disposal API. Bound fresh photo partitions per app lifetime.
const MAX_PHOTO_SESSIONS = 32
let photoSessions = 0
export const isGenuiContents = (contents: WebContents): boolean => boardSessions.has(contents.session)

interface Document { url: string; page: GenuiPageResponse; contents: WebContents; served: boolean; current: () => boolean; images?: ImageAdmission }
let document: Document | undefined
/** Default-off session is reused; photo sessions are never reused across document owners. */
function boardSession(remoteImages: boolean): Promise<Session> {
  if (!remoteImages) return isolated ??= createBoardSession(false)
  if (photoSessions >= MAX_PHOTO_SESSIONS) return Promise.reject(new Error('GenUI photo session limit'))
  photoSessions++
  return createBoardSession(true)
}
async function createBoardSession(remoteImages: boolean): Promise<Session> {
  const s = session.fromPartition(`genui-${randomUUID()}`, { cache: false })
  boardSessions.add(s)
  const owned = () => {
    const d = document
    try { return d && !d.contents.isDestroyed() && d.contents.session === s && d.current() ? d : undefined }
    catch { return undefined }
  }
  s.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  s.setPermissionCheckHandler(() => false)
  s.setDevicePermissionHandler(() => false)
  s.on('will-download', event => event.preventDefault())
  s.webRequest.onBeforeRequest((details, callback) => {
    const d = owned()
    const main = d && !d.served && details.method === 'GET' && details.url === d.url && details.webContentsId === d.contents.id && details.resourceType === 'mainFrame'
    const image = !main && remoteImages && d?.served && d.images?.admit(details)
    callback({ cancel: !(main || image) })
  })
  if (remoteImages) {
    s.webRequest.onCompleted(details => { owned()?.images?.finish(details) })
    s.webRequest.onErrorOccurred(details => { owned()?.images?.finish(details) })
    // No net.fetch, bypassCustomProtocolHandlers or default-session fallback, even after revocation.
    await s.protocol.handle('https', request => {
      const d = owned()
      return d?.served && d.images ? d.images.respond(request) : new Response(null, { status: 403 })
    })
    if (!await s.protocol.isProtocolHandled('https')) throw new Error('GenUI image protocol unavailable')
  }
  await s.protocol.handle(GENUI_SCHEME, request => {
    const d = owned()
    if (!d || d.served || request.url !== d.url || request.method !== 'GET') return new Response(null, { status: 404 })
    d.served = true
    return new Response(d.page.html, { headers: {
      'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
      // Preserve producer script and meta policy; only a validated host stylesheet is added. Enforce opaque origin in the response header.
      'Content-Security-Policy': `${d.page.csp}; sandbox allow-scripts`,
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), display-capture=(), usb=(), serial=(), hid=(), payment=()'
    } })
  })
  return s
}

/** One preview for the initial main-window integration. Revocation is idempotent.
 * HTML never crosses IPC. Optional confirmed draft-only capability; no external navigation, caching or backend writes. */
export class GenuiDrawingWindow {
  private active?: { owner: WebContents; token: string; stop: () => void; layout?: (slot: unknown) => void; chat?: (sender: WebContents, frame: WebFrameMain | null, operation: unknown, text: unknown) => Promise<GenuiChatResult> }

  constructor(private readonly preload?: string, private readonly confirmDraft?: ConfirmDraft) {}

  chat(sender: WebContents, frame: WebFrameMain | null, operation: unknown, text: unknown): Promise<GenuiChatResult> {
    return this.active?.chat?.(sender, frame, operation, text) ?? Promise.resolve('closed')
  }

  revokeOwner(owner: WebContents): void {
    if (this.active?.owner === owner) this.active.stop()
  }

  close(owner: WebContents, token: unknown): void {
    if (this.active?.owner === owner && this.active.token === token) this.active.stop()
  }

  layout(owner: WebContents, token: unknown, slot: unknown): void {
    if (this.active?.owner === owner && this.active.token === token) this.active.layout?.(slot)
  }

  async open(owner: WebContents, request: GenuiOpenRequest, through: Connection, ownerCurrent: () => boolean, insertDraft?: InsertDraft, theme?: unknown, inline?: InlineOptions, remoteImages = false): Promise<boolean> {
    if (typeof remoteImages !== 'boolean' || (inline && remoteImages)) return false
    this.active?.stop()
    const reader = through.bindGenuiPage(request.board, request.profile, remoteImages)
    if (!reader || !ownerCurrent()) return false
    const abort = new AbortController()
    let win: BaseWindow | undefined, contents: WebContents | undefined
    let images: ImageAdmission | undefined
    let timer: ReturnType<typeof setInterval> | undefined
    let detachInline = () => {}, disposeInline = () => {}, tickInline = () => {}
    const current = () => !abort.signal.aborted && !owner.isDestroyed() && ownerCurrent() && reader.isCurrent()
    const stop = () => {
      if (abort.signal.aborted) return
      abort.abort(); reader.revoke(); images?.revoke(); images = undefined
      if (timer) clearInterval(timer)
      disposeInline()
      inline?.closed()
      owner.removeListener('destroyed', stop)
      owner.removeListener('did-start-navigation', navigation)
      if (this.active?.stop === stop) this.active = undefined
      if (contents && document?.contents === contents) document = undefined
      if (contents && !contents.isDestroyed()) contents.close()
      if (win && !win.isDestroyed()) win.destroy()
    }
    const navigation = (details: { isMainFrame: boolean; isSameDocument: boolean }) => { if (details.isMainFrame && !details.isSameDocument) stop() }
    this.active = { owner, token: request.token, stop }
    owner.once('destroyed', stop)
    owner.on('did-start-navigation', navigation)
    timer = setInterval(() => { if (!current()) stop(); else tickInline() }, 100)
    try {
      const history = await through.genuiHistory(request.conversation, request.profile, abort.signal)
      if (!current() || !historyReferencesBoard(history, request.board)) { stop(); return false }
      const received = await reader.read(abort.signal)
      if (!current()) { stop(); return false }
      const presentation = genuiPresentation(received, theme, nativeTheme.shouldUseDarkColors)
      const page = presentation.page
      if ((received.remoteImages === true) !== remoteImages) { stop(); return false }
      const isolatedSession = await boardSession(remoteImages)
      if (!current()) { stop(); return false }
      const { actions, title } = genuiWindowPolicy(page, !!inline, !!(this.preload && this.confirmDraft && insertDraft))
      if (!inline) win = new BaseWindow({ width: 850, height: 700, minWidth: 320, minHeight: 240, show: false, title, backgroundColor: presentation.dark ? '#171717' : '#ffffff' })
      let inlineReady = () => {}
      const view = new WebContentsView({ webPreferences: { session: isolatedSession, sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInSubFrames: false, nodeIntegrationInWorker: false, webSecurity: true, webviewTag: false, devTools: false, spellcheck: false, ...(actions ? { preload: this.preload } : {}) } })
      contents = view.webContents
      if (win) {
        win.contentView.addChildView(view)
        const resize = () => { if (win && !win.isDestroyed()) { const { width, height } = win.getContentBounds(); view.setBounds({ x: 0, y: 0, width, height }) } }
        resize(); win.on('resize', resize); win.on('closed', stop)
      }
      if (inline) {
        const parent = inline.parent
        let attached = false, ready = false, lease = 0, lastMeasure = 0, measuring = false, previousHeight = 0
        const usable = () => current() && !parent.isDestroyed() && parent.isVisible() && parent.isFocused() && !parent.isMinimized() && !!contents && !contents.isDestroyed()
        detachInline = () => {
          lease = 0
          if (attached && !parent.isDestroyed()) parent.contentView.removeChildView(view)
          attached = false
        }
        const hide = () => detachInline()
        parent.on('blur', hide)
        parent.on('hide', hide)
        parent.on('minimize', hide)
        parent.on('resize', hide)
        parent.on('move', hide)
        parent.once('closed', stop)
        disposeInline = () => {
          detachInline()
          parent.removeListener('blur', hide)
          parent.removeListener('hide', hide)
          parent.removeListener('minimize', hide)
          parent.removeListener('resize', hide)
          parent.removeListener('move', hide)
          parent.removeListener('closed', stop)
        }
        tickInline = () => {
          if (!usable() || performance.now() >= lease) { detachInline(); return }
          if (!attached || measuring || performance.now() - lastMeasure < 500 || !contents) return
          measuring = true; lastMeasure = performance.now()
          void contents.executeJavaScript(`(() => { const root = document.getElementById('hb-standalone-root'); return root ? Math.max(root.getBoundingClientRect().height, root.scrollHeight) : 0 })()`).then(raw => {
            const height = genuiInlineHeight(raw)
            if (height !== null && usable() && attached && performance.now() < lease && previousHeight !== height) {
              previousHeight = height
              inline.height(height)
            }
          }).catch(() => {}).finally(() => { measuring = false })
        }
        // Install only after successful loading. No page may attach itself.
        const attach = (slot: unknown) => {
          if (!ready || !usable()) { detachInline(); return }
          const bounds = genuiInlineBounds(slot, owner.getZoomFactor(), parent.getContentBounds())
          if (!bounds) { detachInline(); return }
          try {
            view.setBounds(bounds)
            if (!attached) { parent.contentView.addChildView(view); attached = true }
            lease = performance.now() + GENUI_INLINE_LEASE_MS
          } catch { stop() }
        }
        // Assigned synchronously only on the current generation.
        if (this.active?.stop === stop) this.active.layout = slot => attach(slot)
        // loadURL below marks the generation ready after the strict protocol checks.
        inlineReady = () => { ready = true }
      }
      contents.setWindowOpenHandler(() => ({ action: 'deny' }))
      contents.on('will-navigate', event => event.preventDefault())
      contents.on('will-frame-navigate', event => event.preventDefault())
      contents.on('will-redirect', event => event.preventDefault())
      contents.on('will-attach-webview', event => event.preventDefault())
      contents.on('render-process-gone', stop)
      contents.once('destroyed', stop)
      const url = `${GENUI_SCHEME}://board/${randomUUID()}`
      if (remoteImages) {
        if (typeof received.imageBoardJson !== 'string') { stop(); return false }
        const boardContents = contents
        images = createImageAdmission(received.imageBoardJson, boardContents.id, () => current() && !boardContents.isDestroyed() && document?.contents === boardContents && document.served)
      }
      document = { url, page, contents, served: false, current, ...(images ? { images } : {}) }
      if (actions && this.active && insertDraft && this.confirmDraft) {
        const confirm = this.confirmDraft
        let busy = false
        const valid = () => current() && !!contents && !contents.isDestroyed() && document !== undefined && document.contents === contents &&
          document.served && contents.getURL() === url
        this.active.chat = async (sender, frame, operation, text) => {
          if (!valid() || !contents || sender !== contents || frame !== contents.mainFrame) return 'closed'
          if (!contents.isFocused() || busy) return 'failed'
          const plan = prepareGenuiChat(operation, text)
          if (!plan) return 'failed'
          busy = true
          const deadline = Date.now() + 20_000
          try {
            // This milestone deliberately drafts EVERY request. No automatic send or save.
            // Native confirmation is independent of the board's claimed activation.
            if (!await confirm(plan.text)) return 'failed'
            if (!valid() || Date.now() > deadline) return 'closed'
            const receipt = await insertDraft(plan.text, valid)
            return genuiChatReceipt({ ...plan, operation: 'draft' }, receipt, valid())
          } catch { return 'unknown' }
          finally { busy = false }
        }
      }
      await contents.loadURL(url)
      if (!current() || !document?.served || document.contents !== contents || contents.getURL() !== url) { stop(); return false }
      if (win) win.show()
      else inlineReady()
      return true
    } catch { stop(); return false }
  }
}
