import { beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'

// Desktop issue 2007: the page of a browser task whose chat is off screen draws past its window's edge, and never takes the keys or opens a box.
const electron = vi.hoisted(() => ({ windows: [] as unknown[], session: null as unknown }))
vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => electron.windows, fromWebContents: (page: unknown) => electron.windows.find(w => (w as { webContents: unknown }).webContents === page) ?? null },
  Menu: { buildFromTemplate: () => ({ popup: () => undefined }) },
  WebContentsView: class {
    constructor(options: object) { Object.assign(this, options) }
    setBackgroundColor = vi.fn()
  },
  app: { getPath: () => '/tmp/conduit-2007-page', getName: () => 'Conduit' },
  clipboard: {},
  session: { fromPartition: () => electron.session },
  shell: {}
}))

import { SharedBrowser } from '../src/main/sharedBrowser'
import { withoutPicker } from '../src/main/sharedBrowserFiles'

const key = 'https://hermes.example.com\u001ffurina'
const place = { x: 300, y: 40, width: 640, height: 480, covered: false }

class Page extends EventEmitter {
  constructor(readonly id: number) {
    super()
  }
  ipc = new EventEmitter()
  dead = false
  isDestroyed = () => this.dead
  isFocused = () => false
  focus = vi.fn()
  setZoomFactor = vi.fn()
  getZoomFactor = () => {
    if (this.dead) throw new TypeError('Object has been destroyed')
    return 1
  }
  getURL = () => 'https://a.example/'
  setWindowOpenHandler = vi.fn()
  setBackgroundThrottling = vi.fn()
  beginFrameSubscription = vi.fn()
  endFrameSubscription = vi.fn()
  navigationHistory = { canGoBack: () => false, canGoForward: () => false }
  getLastWebPreferences = (): Record<string, unknown> => ({ sandbox: true })
  executeJavaScript = async () => null
  capturePage = async () => null
}

function setup() {
  const app = new Page(1)
  const children: unknown[] = []
  const window = Object.assign(new EventEmitter(), {
    webContents: app, isDestroyed: () => false, isVisible: () => true, isMinimized: () => false, isFocused: () => true, getContentBounds: () => ({ x: 0, y: 0, width: 1500, height: 900 }),
    contentView: { children, addChildView: (view: unknown) => void children.push(view), removeChildView: (view: unknown) => void children.splice(children.indexOf(view), 1) }
  })
  electron.windows = [window]
  const contents = new Page(7)
  const view = { webContents: contents, setBounds: vi.fn(), setVisible: vi.fn(), setBorderRadius: vi.fn(), getBounds: () => ({ x: 0, y: 0, width: 640, height: 480 }) }
  const turnedDown = vi.fn()
  const browser = new SharedBrowser({ onState: vi.fn(), onHere: vi.fn(), onStill: vi.fn(), onTurnedDown: turnedDown })
  const tab = { id: 't', view, url: 'https://a.example/', title: '', loading: false, byBot: true, ready: true }
  const space = { key, tabs: [tab], activeId: 't', botTabId: 't', presenters: new Map(), windowContents: null, attached: null, working: true, paused: false, still: null, holder: null }
  const inside = browser as unknown as { saveSoon(): void; spaces: Map<string, unknown>; wire(space: unknown, tab: unknown, contents: unknown): void }
  inside.saveSoon = vi.fn()
  inside.spaces.set(key, space)
  inside.wire(space, tab, contents)
  return { app, browser, children, contents, view, window, turnedDown, space, tab }
}
const at = (view: { setBounds: ReturnType<typeof vi.fn> }) => view.setBounds.mock.calls.at(-1)![0] as { x: number; width: number; height: number }

describe('the page of a browser task whose chat is off screen', () => {
  let it2: ReturnType<typeof setup>
  beforeEach(() => {
    it2 = setup()
    it2.browser.present(it2.app as never, key, place)
  })
  const leave = () => {
    it2.browser.setAway(key, it2.window as never)
    it2.browser.present(it2.app as never, key, null)
  }

  // Electron removes the view from the window and can clear its webContents
  // before notifying the page's destroyed listeners (#2651).
  function gone(view: typeof it2.view, clear = true) {
    const page = view.webContents
    const index = it2.children.indexOf(view)
    if (index !== -1) it2.children.splice(index, 1)
    page.dead = true
    if (clear) Reflect.deleteProperty(view, 'webContents')
    page.emit('destroyed')
  }

  for (const clear of [true, false]) {
    it(`a self-closing page leaves no tab to reload on a chat switch (contents cleared: ${clear})`, () => {
      gone(it2.view, clear)
      leave()
      expect(it2.browser.state(key).tabs).toEqual([])
      expect(it2.browser.hands(key)).toBeNull()
    })
  }

  it('ignores destruction of the page a replacement already took over from', () => {
    const replacement = { ...it2.view, webContents: new Page(9) }
    it2.tab.view = replacement
    gone(it2.view)
    leave()
    expect(it2.browser.hands(key)?.contents).toBe(replacement.webContents)
  })

  function popupUnderUser() {
    const user = { ...it2.tab, id: 'user', byBot: false, view: { ...it2.view, webContents: new Page(8) } }
    it2.space.tabs.push(user)
    it2.browser.activate(key, user.id)
    const open = it2.contents.setWindowOpenHandler.mock.calls[0][0]
    open({ url: 'https://a.example/popup' }).createWindow({ ...it2.view, webContents: new Page(9) })
    const popup = it2.space.tabs.find(tab => tab.view.webContents.id === 9)!
    expect(it2.browser.hands(key)?.tabId).toBe(popup.id)
    return { user, popup }
  }

  it('keeps the bot on its opener and the user on their tab after a popup closes underneath', () => {
    const { user, popup } = popupUnderUser()
    gone(popup.view)
    for (let i = 0; i < 2; i++) {
      leave()
      expect(it2.browser.hands(key)?.contents).toBe(it2.contents)
      it2.browser.setAway(key, null)
      it2.browser.present(it2.app as never, key, place)
      expect(it2.children).toEqual([it2.view, user.view])
      expect(it2.browser.state(key).activeId).toBe(user.id)
    }
    it2.browser.release(key)
    expect(it2.children).toEqual([user.view])
  })

  it('can stop drawing a popup even before its destroyed listener runs', () => {
    const { user, popup } = popupUnderUser()
    const page = popup.view.webContents
    page.dead = true
    Reflect.deleteProperty(popup.view, 'webContents')
    it2.browser.setAway(key, it2.window as never)
    expect(it2.browser.hands(key)).toBeNull()
    it2.browser.release(key)
    page.emit('destroyed')
    expect(it2.children).toEqual([user.view])
    expect(it2.browser.state(key).botTabId).toBeUndefined()
  })

  it('does not inherit a previous turn’s opener when its popup closes later', () => {
    const { popup } = popupUnderUser()
    it2.browser.release(key)
    it2.browser.drives(key, popup.id)
    gone(popup.view)
    expect(it2.browser.state(key).botTabId).toBeUndefined()
  })

  it('goes on past the window’s edge at the size it had, drawing', () => {
    expect(at(it2.view)).toMatchObject({ x: 300, width: 640 })
    leave()
    expect(it2.children).toEqual([it2.view])
    expect(at(it2.view)).toEqual({ x: -641, y: 0, width: 640, height: 480 })
    expect(it2.contents.beginFrameSubscription).toHaveBeenCalledTimes(1)
    expect(it2.browser.hands(key)?.tabId).toBe('t')
  })

  it('comes off its window with no task going on, as before', () => {
    it2.browser.present(it2.app as never, key, null)
    expect(it2.children).toEqual([])
    expect(it2.contents.beginFrameSubscription).not.toHaveBeenCalled()
  })

  it('asks nothing of a window whose own page has gone while its panel is still noted (desktop issue 2545)', () => {
    it2.app.dead = true
    expect(() => it2.browser.setAway(key, it2.window as never)).not.toThrow()
  })

  it('is asked for its frames again on every page it goes to, and no more once the task is over', () => {
    leave()
    it2.contents.emit('did-navigate', {}, 'https://b.example/')
    expect(it2.contents.beginFrameSubscription).toHaveBeenCalledTimes(2)
    it2.browser.setAway(key, null)
    expect(it2.contents.endFrameSubscription).toHaveBeenCalledTimes(2)
    expect(it2.children).toEqual([])
  })

  it('is the panel’s again when its chat is back', () => {
    leave()
    it2.browser.setAway(key, null)
    it2.browser.present(it2.app as never, key, place)
    expect(at(it2.view)).toMatchObject({ x: 300, width: 640 })
    expect(it2.contents.endFrameSubscription).toHaveBeenCalled()
  })

  it('takes the keys as a page comes in only on screen', () => {
    it2.contents.emit('did-navigate', {}, 'https://b.example/')
    expect(it2.contents.focus).toHaveBeenCalledTimes(1)
    leave()
    it2.contents.emit('did-navigate', {}, 'https://c.example/')
    expect(it2.contents.focus).toHaveBeenCalledTimes(1)
  })

  it('hands back the keys it is given, and gets none of the user’s', async () => {
    const key = { preventDefault: vi.fn() }
    it2.contents.emit('focus')
    it2.contents.emit('before-input-event', key, { type: 'keyDown', key: 'x' })
    await new Promise(resolve => setImmediate(resolve))
    expect(it2.app.focus).not.toHaveBeenCalled()
    expect(key.preventDefault).not.toHaveBeenCalled()
    leave()
    it2.contents.emit('focus')
    it2.contents.emit('before-input-event', key, { type: 'keyDown', key: 'x' })
    await new Promise(resolve => setImmediate(resolve))
    expect(it2.app.focus).toHaveBeenCalledTimes(1)
    expect(key.preventDefault).toHaveBeenCalledTimes(1)
  })

  it('opens no alert or question, and does on screen', () => {
    expect(it2.contents.getLastWebPreferences().disableDialogs).toBeUndefined()
    leave()
    expect(it2.contents.getLastWebPreferences().disableDialogs).toBe(true)
    expect(it2.turnedDown).toHaveBeenCalledWith(key, 'box')
  })
})

describe('a press in a page out of view', () => {
  const debug = (attach = vi.fn()) => {
    const protocol = Object.assign(new EventEmitter(), { isAttached: () => false, attach, detach: vi.fn(), sendCommand: vi.fn(async () => ({})) })
    return { protocol, contents: { debugger: protocol, isDestroyed: () => false } as never }
  }

  it('has its file picker held back, and says so', async () => {
    const { protocol, contents } = debug()
    const held = vi.fn()
    const result = await withoutPicker(contents, async () => (protocol.emit('message', {}, 'Page.fileChooserOpened', {}), 'done'), held)
    expect(result).toBe('done')
    expect(held).toHaveBeenCalledTimes(1)
    expect(protocol.sendCommand).toHaveBeenLastCalledWith('Page.setInterceptFileChooserDialog', { enabled: false })
  })

  it('goes in once even where the protocol doesn’t take it, and its failure stays its own', async () => {
    const step = vi.fn(async () => 'done')
    expect(await withoutPicker(debug(vi.fn(() => { throw new Error('no') })).contents, step, vi.fn())).toBe('done')
    expect(step).toHaveBeenCalledTimes(1)
    const fails = vi.fn(async () => { throw new Error('its own') })
    await expect(withoutPicker(debug().contents, fails, vi.fn())).rejects.toThrow('its own')
    expect(fails).toHaveBeenCalledTimes(1)
  })
})
