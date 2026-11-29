/**
 * The shared browser in the app: its windows' calls, its own windows, and
 * the bot's side. Hermes' requests for a chat (`preview.read`,
 * `preview.act`) and its events (`preview.open`, `preview.close`) arrive on
 * the dashboard's connection, in this process; they're answered here, with
 * the browser of the bot whose chat a window shows.
 */
import { BrowserWindow, app, ipcMain, webContents, type WebContents } from 'electron'
import { IPC, type GatewayEventMessage } from '../shared/ipc'
import { browserKey, parseBrowserKey, type BrowserAsk, type BrowserBot, type BrowserChat, type BrowserCommand, type BrowserPlace, type BrowserViewing } from '../shared/sharedBrowser'
import { SharedBrowser } from './sharedBrowser'
import { MAX_SELECTION_CHARS, NOT_READY, NO_PAGE, READ_PAGE_TEXT, READ_SELECTION, READ_WAIT_MS, STILL_LOADING_NOTE, answer, failure, windowText, withTabs } from './sharedBrowserBot'
import { createBrowserWindow } from './sharedBrowserWindows'

/** Hermes' requests the shared browser answers. */
export const BROWSER_REQUEST_METHODS: readonly string[] = ['preview.read', 'preview.act']

const BOT_METHODS = new Set(BROWSER_REQUEST_METHODS)

function place(raw: unknown): BrowserPlace | null {
  const value = raw as Partial<BrowserPlace> | null
  if (!value) return null
  const numbers = [value.x, value.y, value.width, value.height]
  if (!numbers.every(n => typeof n === 'number' && Number.isFinite(n))) return null
  return { x: value.x!, y: value.y!, width: Math.max(0, value.width!), height: Math.max(0, value.height!), covered: value.covered === true }
}

export interface SharedBrowserApp {
  browser: SharedBrowser
  /** A gateway event of the dashboard at `host`: the bot's opens and closes. */
  event(host: string, event: GatewayEventMessage): void
  /**
   * One of Hermes' requests for a chat on the dashboard at `host`: the
   * answer, or null when no window here shows that chat (the connection
   * declines it, so Hermes hears that at once).
   */
  request(host: string, method: string, params: Record<string, unknown>): Promise<Record<string, unknown>> | null
}

export function installSharedBrowser(): SharedBrowserApp {
  /** The chat each window shows, by its page's id. */
  const chats = new Map<number, BrowserChat>()
  const windows = new Map<string, BrowserWindow>()
  const pageOf = (contentsId: number): WebContents | null => {
    for (const window of BrowserWindow.getAllWindows()) if (!window.isDestroyed() && window.webContents.id === contentsId) return window.webContents
    return null
  }
  /** To one of the app's pages: a window's own, or a chat docked in one (a frame of the app's page). */
  const sendTo = (contentsId: number, channel: string, payload: unknown) => {
    const page = pageOf(contentsId) ?? webContents.fromId(contentsId)
    if (page && !page.isDestroyed()) page.send(channel, payload)
  }
  const broadcast = (channel: string, payload: unknown) => {
    for (const window of BrowserWindow.getAllWindows()) if (!window.isDestroyed()) window.webContents.send(channel, payload)
  }
  /** The windows whose chat is with this browser's bot. */
  const chatWindows = (key: string): number[] => [...chats].filter(([, chat]) => chat.key === key).map(([id]) => id)

  const browser = new SharedBrowser({
    onState: state => broadcast(IPC.browserStateChanged, state),
    onHere: (contentsId, key, here) => sendTo(contentsId, IPC.browserHere, { key, here }),
    onStill: (contentsId, key, picture) => sendTo(contentsId, IPC.browserStill, { key, picture }),
    onAsk: (key, ask) => {
      const payload: BrowserAsk = { key, ...ask }
      // To the chat beside the browser, and to that one only: the window whose panel has the page when it shows a chat with this bot, else the first window that does, else the app's first window.
      const targets = chatWindows(key)
      const beside = targets.find(id => browser.presents(id, key)) ?? targets[0] ?? BrowserWindow.getAllWindows().find(w => !w.isDestroyed())?.webContents.id
      if (beside !== undefined) sendTo(beside, IPC.browserAsk, payload)
    }
  })
  browser.focusRequests = (contentsId, key) => sendTo(contentsId, IPC.browserFocusAddress, key)

  app.on('browser-window-created', (_event, window) => {
    const id = window.webContents.id
    window.webContents.on('did-start-navigation', navigation => {
      // A reloaded page shows nothing until it says so again.
      if (navigation.isMainFrame && !navigation.isSameDocument) {
        browser.forget(id)
        chats.delete(id)
      }
    })
    window.on('closed', () => {
      browser.forget(id)
      chats.delete(id)
    })
  })
  app.on('before-quit', () => browser.closeAll())

  ipcMain.handle(IPC.browserState, (_event, key: unknown) => (typeof key === 'string' && parseBrowserKey(key) ? browser.state(key) : null))
  ipcMain.on(IPC.browserCommand, (_event, key: unknown, command: unknown) => {
    if (typeof key !== 'string' || !parseBrowserKey(key) || !command || typeof (command as { kind?: unknown }).kind !== 'string') return
    browser.command(key, command as BrowserCommand)
  })
  ipcMain.on(IPC.browserPresent, (event, key: unknown, at: unknown, botName: unknown) => {
    if (typeof key !== 'string' || !parseBrowserKey(key)) return
    // Only a window's own page says where its page area is: a frame inside one has no window to lay the page over.
    if (!pageOf(event.sender.id)) return
    browser.present(event.sender, key, place(at), typeof botName === 'string' && botName ? botName : undefined, windows.get(key)?.webContents.id === event.sender.id)
  })
  ipcMain.on(IPC.browserClaim, (event, key: unknown) => {
    if (typeof key === 'string') browser.claim(event.sender, key)
  })
  ipcMain.on(IPC.browserOpenWindow, (_event, raw: unknown) => {
    const bot = raw as Partial<BrowserBot> | null
    if (!bot || typeof bot.host !== 'string' || !bot.host || typeof bot.profile !== 'string' || !bot.profile) return
    const key = browserKey(bot.host, bot.profile)
    const had = windows.get(key)
    if (had && !had.isDestroyed()) return had.focus()
    const window = createBrowserWindow({ host: bot.host, profile: bot.profile, ...(typeof bot.botName === 'string' && bot.botName ? { botName: bot.botName } : {}) }, () => {
      if (windows.get(key) === window) windows.delete(key)
    })
    windows.set(key, window)
  })
  ipcMain.on(IPC.browserCloseWindow, (_event, key: unknown) => {
    const window = typeof key === 'string' ? windows.get(key) : undefined
    if (window && !window.isDestroyed()) window.close()
  })
  ipcMain.on(IPC.browserChat, (event, raw: unknown) => {
    const chat = raw as Partial<BrowserChat> | null
    const sessionId = chat && typeof chat.sessionId === 'string' && chat.sessionId ? chat.sessionId : null
    const key = chat && typeof chat.key === 'string' && parseBrowserKey(chat.key) ? chat.key : null
    const id = event.sender.id
    if (!sessionId && !key) return void chats.delete(id)
    // A docked chat's frame goes without its window closing: its chat goes with it.
    if (!chats.has(id)) event.sender.once('destroyed', () => chats.delete(id))
    chats.set(id, { sessionId, key })
  })
  ipcMain.handle(IPC.browserViewing, async (_event, key: unknown): Promise<BrowserViewing | null> => {
    if (typeof key !== 'string') return null
    const page = browser.active(key)
    if (!page || !/^https?:\/\//i.test(page.url)) return null
    let selection = ''
    try {
      const picked: unknown = await page.contents.executeJavaScript(READ_SELECTION, true)
      if (typeof picked === 'string') selection = picked.trim().slice(0, MAX_SELECTION_CHARS)
    } catch {
      // The page is still loading, or went away: the message goes with the page alone.
    }
    return { url: page.url, title: page.title, selection }
  })
  ipcMain.handle(IPC.browserClear, async (_event, key: unknown) => {
    if (typeof key === 'string' && parseBrowserKey(key)) await browser.clear(key)
  })

  /** The browser of the bot whose chat a window here shows, for one of Hermes' sessions on a dashboard. */
  const browserFor = (host: string, sessionId: unknown): { key: string; contentsId: number } | null => {
    if (typeof sessionId !== 'string' || !sessionId) return null
    for (const [contentsId, chat] of chats) {
      if (chat.sessionId !== sessionId || !chat.key) continue
      if (parseBrowserKey(chat.key)?.host === host) return { key: chat.key, contentsId }
    }
    return null
  }

  const read = async (key: string, params: Record<string, unknown>): Promise<Record<string, unknown>> => {
    const page = browser.active(key)
    if (!page || !page.url) return failure(NO_PAGE)
    // A page still loading is waited for: read too early it's half a page that looks whole.
    const loading = () => browser.state(key).tabs.find(tab => tab.id === page.tabId)?.loading === true
    for (let waited = 0; waited < READ_WAIT_MS && loading(); waited += 100) await new Promise(resolve => setTimeout(resolve, 100))
    try {
      const got = (await page.contents.executeJavaScript(READ_PAGE_TEXT, true)) as { text?: unknown; title?: unknown; url?: unknown; ready?: unknown } | null
      // Still without its document after the wait: there's nothing to read yet. A page whose document is in but keeps bringing things in (a feed, an ad) is read, and says so.
      if (got?.ready === false) return failure(NOT_READY)
      const text = typeof got?.text === 'string' ? got.text : ''
      const state = browser.state(key)
      const read = withTabs(
        windowText({ url: typeof got?.url === 'string' && got.url ? got.url : page.url, title: typeof got?.title === 'string' && got.title ? got.title : page.title, text }, params.start, params.count),
        state.tabs,
        page.tabId
      )
      return answer(loading() ? { ...read, note: `${read.note ?? ''} ${STILL_LOADING_NOTE}`.trim() } : read)
    } catch {
      return failure(NOT_READY)
    }
  }

  return {
    browser,
    event(host, event) {
      if (event.type !== 'preview.open' && event.type !== 'preview.close') return
      const found = browserFor(host, event.session_id)
      if (!found) return
      const payload = (event.payload ?? {}) as { url?: unknown; label?: unknown }
      if (event.type === 'preview.close') {
        browser.closeForBot(found.key, payload.url)
        return
      }
      const opened = browser.openForBot(found.key, payload.url, typeof payload.label === 'string' ? payload.label.slice(0, 120) : undefined)
      // The panel shows in the window whose chat asked, so the page the bot opened is in front of the user.
      if (opened) sendTo(found.contentsId, IPC.browserReveal, found.key)
    },
    request(host, method, params) {
      if (!BOT_METHODS.has(method)) return null
      const found = browserFor(host, params.session_id)
      if (!found) return null
      if (method === 'preview.read') return read(found.key, params)
      return Promise.resolve(failure('Conduit’s shared browser can’t be driven by this version of the app yet.'))
    }
  }
}
