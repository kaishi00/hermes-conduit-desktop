import { BrowserWindow, dialog, ipcMain, type IpcMainEvent, type IpcMainInvokeEvent, type WebContents, type WebFrameMain } from 'electron'
import { randomUUID } from 'node:crypto'
import { t } from '../shared/i18n'
import type { GenuiChatResult } from './genuiActionPolicy'
import { IPC, type GenuiFocus } from '../shared/ipc'
import type { Connection } from './connection'
import { genuiFocus, genuiRequest, sameGenuiFocus, validToken } from './genuiOwner'
import { GenuiDrawingWindow } from './genuiWindow'

interface Sources {
  mainContents: () => WebContents | null
  shownHost: () => string | null
  connectionOf: (id: number) => Connection | null
  boardPreload?: string
  // Test fixture supplies confirmation; production uses the native dialog.
  confirmDraft?: (text: string) => Promise<boolean>
}

/** The app's trusted top frame reports the currently visible conversation.
 * This is a UI-lifetime gate, not a new authorization mechanism: the drawing
 * window still independently fetches authenticated transcript evidence.
 * Never expose these channels to a GenUI document or generic preview. */
export function registerGenuiIpc(sources: Sources): void {
  const confirm = sources.confirmDraft ?? (async (text: string) => {
    const preview = text.slice(0, 600).replace(/[\p{Cf}\p{Cc}]/gu, c => c === '\n' || c === '\t' ? c : '\uFFFD')
    const answer = await dialog.showMessageBox({ type: 'question', title: t('GenUI draft'), message: t('Insert this board message into its chat composer?'),
      detail: preview + (text.length > 600 ? '\n' + t('… (preview truncated; review the complete draft in the composer)') : '') + '\n\n' + t('Nothing will be sent automatically.'),
      buttons: [t('Cancel'), t('Insert draft')], defaultId: 0, cancelId: 0, noLink: true })
    return answer.response === 1
  })
  const drawings = new GenuiDrawingWindow(sources.boardPreload, confirm)
  let pending: { id: string; owner: WebContents; finish: (receipt: GenuiChatResult) => void; current: () => boolean } | undefined
  type Focus = { owner: WebContents; frame: WebFrameMain; epoch?: string; value: GenuiFocus; through: Connection; binding: NonNullable<ReturnType<Connection['bindGenuiConnection']>>; dispose: () => void }
  let focus: Focus | undefined
  let photoConsent: { owner: WebContents; token: string } | undefined
  const trusted = (owner: WebContents, frame: WebFrameMain | null): frame is WebFrameMain => {
    try { return !owner.isDestroyed() && owner === sources.mainContents() && !!frame && frame === owner.mainFrame } catch { return false }
  }
  const clear = () => {
    const previous = focus
    focus = undefined
    photoConsent = undefined
    pending?.finish('unknown')
    if (!previous) return
    previous.binding.revoke()
    previous.dispose()
    drawings.revokeOwner(previous.owner)
  }
  const current = (f: Focus) => focus === f && trusted(f.owner, f.frame) && sources.shownHost() === f.value.host &&
    sources.connectionOf(f.owner.id) === f.through && f.through.current().url === f.value.host && f.binding.isCurrent()
  ipcMain.on(IPC.genuiFocus, (event: IpcMainEvent, input: unknown, epoch: unknown) => {
    const owner = event.sender, frame = event.senderFrame
    if (!trusted(owner, frame)) return
    // Replacing even an identical tuple revokes the old lifetime. A late reply
    // from a previous visit to the same conversation must not resurrect it.
    clear()
    const value = genuiFocus(input, sources.shownHost())
    const through = sources.connectionOf(owner.id)
    if (!value || !through || through.current().url !== value.host) return
    const binding = through.bindGenuiConnection()
    if (!binding) return
    const gone = () => clear()
    const navigation = (details: { isMainFrame: boolean; isSameDocument: boolean }) => { if (details.isMainFrame && !details.isSameDocument) clear() }
    owner.once('destroyed', gone)
    owner.on('did-start-navigation', navigation)
    focus = { owner, frame, epoch: validToken(epoch) ? epoch : undefined, value, through, binding, dispose: () => {
      owner.removeListener('destroyed', gone)
      owner.removeListener('did-start-navigation', navigation)
    } }
  })
  ipcMain.handle(IPC.genuiOpen, async (event: IpcMainInvokeEvent, input: unknown, theme: unknown, inline: unknown, remoteImages: unknown): Promise<boolean> => {
    const owner = event.sender, frame = event.senderFrame, f = focus
    if (!trusted(owner, frame) || !f || f.owner !== owner || f.frame !== frame || !current(f)) return false
    const request = genuiRequest(input, sources.shownHost())
    if (!request || !sameGenuiFocus(request, f.value)) return false
    // The inline child is drawing-only. Do not supply a board preload or draft
    // capability, even if the focused transcript has a valid composer epoch.
    if (inline !== undefined && typeof inline !== 'boolean') return false
    if (remoteImages !== undefined && typeof remoteImages !== 'boolean') return false
    if (inline === true && remoteImages === true) return false
    photoConsent = undefined
    if (remoteImages === true) {
      if (!owner.isFocused()) return false
      const consent = { owner, token: request.token }
      photoConsent = consent
      try {
        const answer = await dialog.showMessageBox({ type: 'question', title: t('GenUI photos'),
          message: t('Load external pictures for this board?'),
          detail: t('Image providers may see your IP address and requested image URLs. Pictures are off by default. This permission is for this board window only.'),
          buttons: [t('Cancel'), t('Load photos')], defaultId: 0, cancelId: 0, noLink: true })
        if (photoConsent !== consent || !current(f) || answer.response !== 1) return false
      } catch { return false }
      finally { if (photoConsent === consent) photoConsent = undefined }
    }
    if (inline === true) {
      const parent = BrowserWindow.fromWebContents(owner)
      if (!parent || parent.isDestroyed()) return false
      return drawings.open(owner, request, f.through, () => current(f), undefined, theme, {
        parent, height: height => { if (current(f)) owner.send(IPC.genuiHeight, request.token, height) },
        closed: () => { if (!owner.isDestroyed()) { try { owner.send(IPC.genuiInlineClosed, request.token) } catch {} } }
      })
    }
    const insert = f.epoch ? (text: string, documentCurrent: () => boolean): Promise<GenuiChatResult> => {
      if (!current(f) || !documentCurrent() || !f.epoch) return Promise.resolve('closed')
      if (pending) return Promise.resolve('failed')
      const id = randomUUID(), epoch = f.epoch
      return new Promise(resolve => {
        const valid = () => current(f) && documentCurrent()
        const finish = (receipt: GenuiChatResult) => {
          if (pending?.id !== id) return
          pending = undefined
          clearTimeout(timer)
          resolve(valid() ? receipt : 'unknown')
        }
        const timer = setTimeout(() => finish('unknown'), 5000)
        pending = { id, owner, finish, current: valid }
        try { owner.send(IPC.genuiDraftRequest, { id, epoch, focus: f.value, text }) }
        catch { finish('unknown') }
      })
    } : undefined
    return drawings.open(owner, request, f.through, () => current(f), insert, theme, undefined, remoteImages === true)
  })
  ipcMain.handle(IPC.genuiBoardChat, (event: IpcMainInvokeEvent, operation: unknown, text: unknown) =>
    drawings.chat(event.sender, event.senderFrame, operation, text))
  ipcMain.on(IPC.genuiDraftAck, (event: IpcMainEvent, id: unknown, inserted: unknown) => {
    const p = pending
    if (!p || !trusted(event.sender, event.senderFrame) || event.sender !== p.owner || id !== p.id || typeof inserted !== 'boolean') return
    p.finish(p.current() ? (inserted ? 'drafted' : 'closed') : 'unknown')
  })
  ipcMain.on(IPC.genuiLayout, (event: IpcMainEvent, token: unknown, slot: unknown) => {
    const f = focus
    if (!trusted(event.sender, event.senderFrame) || !f || !current(f) || f.owner !== event.sender) return
    drawings.layout(event.sender, token, slot)
  })
  ipcMain.on(IPC.genuiClose, (event: IpcMainEvent, token: unknown) => {
    if (trusted(event.sender, event.senderFrame)) {
      if (photoConsent?.owner === event.sender && photoConsent.token === token) photoConsent = undefined
      drawings.close(event.sender, token)
    }
  })
}
