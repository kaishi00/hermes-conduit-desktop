/**
 * The wake phrase on this computer (Wake phrase, #174): Vosk listens in a
 * hidden window, offline, with the model downloaded for the language the
 * person picked. The main window says which phrases to listen for, or null
 * to stop; the listener reports which one it heard. Nothing is recorded or
 * kept, and the window (with the microphone) closes whenever it stops.
 */
import { app, BrowserWindow, ipcMain, net, powerMonitor, protocol, type WebContents } from 'electron'
import { join } from 'node:path'
import { IPC, type LocalTalkEvent, type WakeListenerState, type WakeModelChoice, type WakeModelsState } from '../shared/ipc'
import { WAKE_MODEL_SCHEME, wakeModelFolder, wakeModelKeyOf, wakeModelUrl } from '../shared/wakeModel'
import { WakeModels } from './wakeModels'
import { listeningPhrases, wakeOwner, type WakeWant } from './wakeWants'

/** The model's scheme, registered with the page scheme's before the app is ready: the listener's worker fetches it from a page of another origin. */
export const WAKE_MODEL_PRIVILEGES: Electron.CustomScheme = {
  scheme: WAKE_MODEL_SCHEME,
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true }
}

type Report = { kind: 'words'; text: string; clean?: boolean } | { kind: 'heard'; index: number } | { kind: 'listening' } | { kind: 'failed'; error: string }

export function registerWake(): { isListener: (window: BrowserWindow) => boolean } {
  const models = new WakeModels(join(app.getPath('userData'), 'wake-model'), url => net.fetch(url, { cache: 'no-store' }))
  let choices: WakeModelChoice[] | null = null
  let downloading: WakeModelsState['downloading'] = null
  let error: string | undefined
  let activeDownload: { controller: AbortController; page: WebContents; callId: unknown } | null = null
  let listener: BrowserWindow | null = null
  // The isolated Vosk window belongs to exactly one requesting page during a
  // Classic call, Voice Control request or explicit Talk hold. Keep wake phrases suspended while that owner exists.
  type Caller = { page: WebContents; id: string; cleanup: () => void; hold?: 'opening' | 'listening' | 'draining' | 'idle'; timer?: ReturnType<typeof setTimeout>; scope?: string; modelKey?: string; keepModel?: boolean; idleUntil?: number }
  let caller: Caller | null = null
  type TalkEnd = Extract<LocalTalkEvent, { kind: 'ended' }>['reason']
  /** What each window asked to wake to, in the order they asked (issue #1480). */
  const wants = new Map<number, WakeWant<WebContents>>()
  const watched = new Set<number>()
  /** What the one listener hears: every window's phrases, each once. */
  let phrases: string[] | null = null
  let heardState: WakeListenerState = { state: 'off' }

  /**
   * The model's and the listener's state, to every window that can show it: a
   * dashboard window's Settings page shows the wake phrase too (issue #1480).
   * Never the listener's own page, which only reads phrases and reports back.
   */
  const send = (channel: string, value: unknown) => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (window === listener || window.isDestroyed() || window.webContents.isDestroyed()) continue
      window.webContents.send(channel, value)
    }
  }
  /** The folder the listener's engine keeps the installed model in, or null without one. */
  const copy = async () => {
    const key = await models.copyKey()
    return key ? wakeModelFolder(wakeModelUrl(key)) : null
  }
  const state = async (): Promise<WakeModelsState> => ({ choices, installed: await models.installed(), copy: await copy(), downloading, error, listener: heardState })
  const changed = async () => send(IPC.wakeModelsChanged, await state())
  const listenerState = (value: WakeListenerState) => {
    heardState = value
    send(IPC.wakeListener, value)
  }

  ipcMain.handle(IPC.wakeModels, async (_event, installedOnly?: unknown) => {
    if (!choices && installedOnly !== true) {
      try {
        choices = await models.catalog()
        error = undefined
      } catch (e) {
        error = e instanceof Error ? e.message : String(e)
      }
    }
    return state()
  })

  ipcMain.handle(IPC.wakeDownload, async (event, lang: unknown, callId?: unknown) => {
    const choice = choices?.find(c => c.lang === lang)
    if (caller?.hold === 'idle') releaseCaller(false, 'interrupted', false)
    if (downloading || caller) return 'busy'
    if (!choice) return 'failed'
    const abort = new AbortController()
    activeDownload = { controller: abort, page: event.sender, callId }
    downloading = { lang: choice.lang, received: 0, total: choice.bytes }
    error = undefined
    stopListener()
    void changed()
    let last = 0
    try {
      await models.download(
        choice,
        (received, total) => {
          downloading = { lang: choice.lang, received, total }
          if (Date.now() - last > 250) {
            last = Date.now()
            void changed()
          }
        },
        abort.signal
      )
      return 'installed'
    } catch (e) {
      error = abort.signal.aborted ? undefined : e instanceof Error ? e.message : String(e)
      return 'failed'
    } finally {
      downloading = null
      activeDownload = null
      await changed()
      if (phrases) startListener()
    }
  })

  ipcMain.on(IPC.wakeCancel, (event, callId?: unknown) => {
    // Settings explicitly cancels the visible global download. A closing Classic
    // bar may still be awaiting a busy reply, so match its call before aborting.
    if (activeDownload && (callId === undefined ||
      (activeDownload.page === event.sender && activeDownload.callId === callId))) {
      activeDownload.controller.abort()
    }
  })

  ipcMain.handle(IPC.wakeRemove, async () => {
    stopListener()
    if (caller) releaseCaller(true)
    await models.remove()
    await changed()
  })

  /** What the one listener should hear now: started, re-sent, or stopped when no window asks (issue #1480). */
  const listen = () => {
    const asking = listeningPhrases([...wants.values()])
    phrases = asking.length ? asking : null
    // Background wake (if already enabled separately) preempts an idle model.
    if (phrases && caller?.hold === 'idle') { releaseCaller(false); return }
    if (caller) return
    if (!phrases) return stopListener()
    if (listener && !listener.isDestroyed()) listener.webContents.send(IPC.wakePhrases, phrases)
    else startListener()
  }

  ipcMain.on(IPC.wakeListen, (event, value: unknown) => {
    const page = event.sender
    if (page.isDestroyed()) return
    const next = Array.isArray(value) ? value.filter((p): p is string => typeof p === 'string') : null
    if (next?.length) {
      wants.set(page.id, { page, phrases: next })
      // A window that goes away takes its phrases with it; the others keep listening.
      if (!watched.has(page.id)) {
        watched.add(page.id)
        page.once('destroyed', () => {
          watched.delete(page.id)
          if (wants.get(page.id)?.page === page) {
            wants.delete(page.id)
            listen()
          }
        })
      }
    } else wants.delete(page.id)
    listen()
  })

  const fromListener = (sender: WebContents) => !!listener && !listener.isDestroyed() && sender === listener.webContents

  ipcMain.handle(IPC.wakeModelCopy, copy)

  ipcMain.handle(IPC.wakeModelUrl, async event => {
    if (!fromListener(event.sender)) throw new Error('not the listener')
    const key = await models.copyKey()
    if (!key) throw new Error('no model')
    return wakeModelUrl(key)
  })

  // The model itself, at the one address its download has (issue 1462): the engine fetches it the first time and
  // finds its unpacked copy after that. Only the kept download answers, so an old address never unpacks again.
  protocol.handle(WAKE_MODEL_SCHEME, async request => {
    const key = wakeModelKeyOf(request.url)
    if (!key || key !== (await models.copyKey())) return new Response('Not found', { status: 404 })
    const bytes = await models.read()
    return new Response(bytes, {
      headers: { 'Content-Type': 'application/gzip', 'Content-Length': String(bytes.byteLength), 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' }
    })
  })

  ipcMain.on(IPC.wakeReport, (event, report: Report) => {
    if (!fromListener(event.sender)) return
    if (caller) {
      const { page, id } = caller
      if (page.isDestroyed()) return releaseCaller(false)
      if (caller.hold) {
        if (BrowserWindow.getFocusedWindow()?.webContents !== page) return releaseCaller(true)
        if (report.kind === 'listening' && caller.hold === 'opening') {
          caller.hold = 'listening'
          tellTalk(page, { id, kind: 'listening' })
        } else if (report.kind === 'words' && caller.hold === 'draining' && typeof report.text === 'string' && report.text.length <= 2100) {
          if (report.clean === true && caller.keepModel && caller.scope && caller.modelKey && !phrases) {
            const owner = caller
            owner.hold = 'idle'
            owner.idleUntil = Date.now() + 45_000
            clearTimeout(owner.timer)
            owner.timer = setTimeout(() => { if (caller === owner && owner.hold === 'idle') releaseCaller(false) }, 45_000)
          } else releaseCaller(false)
          tellTalk(page, { id, kind: 'words', text: report.text })
        } else if (report.kind === 'failed') releaseCaller(true)
        return
      }
      if (report.kind === 'listening') page.send(IPC.guestHeard, { id, ready: true })
      else if (report.kind === 'words' && typeof report.text === 'string' && report.text.length <= 32000) {
        stopListener(false)
        page.send(IPC.guestHeard, { id, text: report.text })
      } else releaseCaller(true)
      return
    }
    if (report.kind === 'heard' && Number.isInteger(report.index)) {
      // The phrase goes back to the window that asked for it, with its own index (issue #1480).
      const focused = BrowserWindow.getFocusedWindow()
      const focusedId = focused && !focused.isDestroyed() ? focused.webContents.id : null
      const heard = wakeOwner([...wants.values()], report.index, focusedId)
      if (heard && !heard.page.isDestroyed()) heard.page.send(IPC.wakeHeard, heard.index)
    } else if (report.kind === 'listening') listenerState({ state: 'listening' })
    else if (report.kind === 'failed') {
      listenerState({ state: 'failed', error: String(report.error) })
      stopListener(false)
    }
  })

  function tellTalk(page: WebContents, event: LocalTalkEvent) {
    if (!page.isDestroyed()) page.send(IPC.localTalkEvent, event)
  }

  function releaseCaller(failed: boolean, reason: TalkEnd = 'interrupted', restoreWake = true) {
    if (!caller) return
    const { page, id, cleanup, hold, timer } = caller
    caller = null
    clearTimeout(timer)
    cleanup()
    stopListener(false)
    if (failed && hold !== 'idle' && !page.isDestroyed()) {
      if (hold) tellTalk(page, { id, kind: 'ended', reason })
      else page.send(IPC.guestHeard, { id })
    }
    if (restoreWake && phrases) void startListener()
  }

  function ownCaller(page: WebContents, id: string, hold?: Caller['hold']): Caller {
    const gone = () => releaseCaller(false)
    const owner = {
      page, id, hold, cleanup: () => {
        page.off('destroyed', gone)
        page.off('render-process-gone', gone)
        page.off('did-start-loading', gone)
      }
    }
    page.once('destroyed', gone)
    page.once('render-process-gone', gone)
    page.once('did-start-loading', gone)
    caller = owner
    return owner
  }

  ipcMain.on(IPC.localTalk, ({ sender: page, senderFrame }, id: unknown, action: unknown, scope: unknown, keep: unknown) => {
    if (typeof id !== 'string' || !id || id.length > 100 || page.isDestroyed() || fromListener(page) || (senderFrame && senderFrame !== page.mainFrame)) return
    if (action === 'clear-warm') {
      if (caller?.hold === 'idle' && caller.page === page && caller.scope === scope) releaseCaller(false)
      return
    }
    if (action === 'hold') {
      if (BrowserWindow.getFocusedWindow()?.webContents !== page) {
        tellTalk(page, { id, kind: 'ended', reason: 'busy' })
        return
      }
      const validScope = typeof scope === 'string' && !!scope && scope.length <= 100 ? scope : undefined
      const retain = keep === true && !!validScope
      let reuse: BrowserWindow | undefined
      if (caller?.hold === 'idle') {
        if (caller.page === page && caller.id === id) return
        if (retain && caller.page === page && caller.scope === validScope && Date.now() < (caller.idleUntil ?? 0) && listener && !listener.isDestroyed()) reuse = listener
        else releaseCaller(false, 'interrupted', false)
      } else if (caller?.hold && caller.page === page && caller.id === id) return
      if ((caller && !reuse) || downloading) {
        tellTalk(page, { id, kind: 'ended', reason: 'busy' })
        return
      }
      const owner = reuse && caller ? caller : ownCaller(page, id, 'opening')
      owner.id = id
      owner.scope = validScope
      owner.hold = 'opening'
      owner.keepModel = retain
      owner.idleUntil = undefined
      clearTimeout(owner.timer)
      if (!reuse) stopListener(false)
      owner.timer = setTimeout(() => { if (caller === owner && owner.id === id) releaseCaller(true) }, 20_000)
      void models.copyKey().then(key => {
        if (caller !== owner || owner.id !== id) return
        if (!key) return releaseCaller(true, 'missing')
        if (BrowserWindow.getFocusedWindow()?.webContents !== page) return releaseCaller(true)
        if (reuse && listener === reuse && key === owner.modelKey) {
          reuse.webContents.send(IPC.wakeNextHold)
          return
        }
        stopListener(false)
        owner.modelKey = key
        openListener('hold')
      }, () => { if (caller === owner && owner.id === id) releaseCaller(true) })
      return
    }
    const owner = caller
    if (!owner?.hold || owner.page !== page || owner.id !== id) return
    if (BrowserWindow.getFocusedWindow()?.webContents !== page) return releaseCaller(true)
    if (owner.hold === 'idle') return
    if (action === 'cancel' || (action === 'release' && owner.hold === 'opening')) return releaseCaller(false)
    if (action !== 'release' || owner.hold !== 'listening' || !listener || listener.isDestroyed()) return
    owner.hold = 'draining'
    clearTimeout(owner.timer)
    owner.timer = setTimeout(() => { if (caller === owner) releaseCaller(true) }, 4_000)
    listener.webContents.send(IPC.wakeRelease)
  })

  ipcMain.on(IPC.guestListen, ({ sender: page }, id: string, action: string) => {
    if (typeof id !== 'string' || !id || id.length > 100 || page.isDestroyed() || fromListener(page)) return
    const starting = action === 'listen' || action === 'command'
    if (caller?.hold === 'idle' && starting) releaseCaller(false, 'interrupted', false)
    if (caller && (caller.hold || caller.page !== page || caller.id !== id)) {
      if (starting) page.send(IPC.guestHeard, { id })
      return
    }
    if (action === 'end') return releaseCaller(false)
    if (action === 'mute') {
      if (caller) stopListener(false)
      return
    }
    if (action === 'finish') {
      if (caller && listener && !listener.isDestroyed()) listener.webContents.send(IPC.wakeFinish)
      return
    }
    if (action !== 'listen' && action !== 'command') return
    if (downloading) return page.send(IPC.guestHeard, { id })
    if (!caller) {
      stopListener()
      ownCaller(page, id)
    }
    stopListener(false)
    openListener(action === 'command' ? 'command' : 'classic')
  })

  async function startListener() {
    if (caller || listener || !phrases || downloading) return
    if (!(await models.installed())) return listenerState({ state: 'off' })
    if (caller || listener || !phrases || downloading) return
    openListener('wake')
  }

  function openListener(mode: 'wake' | 'classic' | 'command' | 'hold') {
    const exclusive = mode !== 'wake'
    const window = new BrowserWindow({
      show: false,
      width: 200,
      height: 200,
      webPreferences: {
        preload: join(__dirname, '../preload/wake.js'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        backgroundThrottling: false
      }
    })
    listener = window
    if (!exclusive) listenerState({ state: 'starting' })
    window.on('closed', () => {
      if (listener !== window) return
      listener = null
      if (exclusive) releaseCaller(true)
    })
    window.webContents.on('render-process-gone', () => {
      if (listener !== window) return
      if (exclusive) return releaseCaller(true)
      listenerState({ state: 'failed', error: 'The listener stopped.' })
      stopListener(false)
    })
    window.webContents.once('did-finish-load', () => {
      if (!exclusive && phrases && !window.isDestroyed()) window.webContents.send(IPC.wakePhrases, phrases)
    })
    const hash = exclusive ? mode : ''
    const load = process.env.ELECTRON_RENDERER_URL
      ? window.loadURL(`${process.env.ELECTRON_RENDERER_URL}/wake.html#${hash}`)
      : window.loadFile(join(__dirname, '../renderer/wake.html'), { hash })
    void load.catch(() => { if (exclusive && listener === window) releaseCaller(true) })
  }

  function stopListener(announce = true) {
    const window = listener
    listener = null
    if (window && !window.isDestroyed()) window.destroy()
    if (announce) listenerState({ state: 'off' })
  }

  const interruptTalk = () => { if (caller?.hold) releaseCaller(true) }
  powerMonitor.on('suspend', interruptTalk)
  powerMonitor.on('lock-screen', interruptTalk)
  app.on('browser-window-blur', (_event, window) => {
    if (caller?.hold && caller.page === window.webContents) releaseCaller(true)
  })
  app.on('before-quit', () => stopListener(false))
  return { isListener: window => window === listener }
}
