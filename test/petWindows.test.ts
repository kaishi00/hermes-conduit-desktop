import { beforeEach, describe, expect, it, vi } from 'vitest'
import { anchoredBounds, droppedBounds, inside, keptOn, keptPetsOut, petWindowHash, petWindowProfile, popsOut } from '../src/shared/petWindows'
import { petsOutList, petsOutOn } from '../src/renderer/src/state/petsOutList'
import { aimedPlace } from '../src/renderer/src/state/quickAskPlace'
import { IPC } from '../src/shared/ipc'

// Main-process pet windows: a fake Electron keeps the windows the class makes, their titles and what they're sent.
const electron = vi.hoisted(() => {
  interface Sent {
    channel: string
    args: unknown[]
  }
  class Contents {
    sent: Sent[] = []
    handlers = new Map<string, (...args: unknown[]) => void>()
    setWindowOpenHandler = vi.fn()
    on = (name: string, listener: (...args: unknown[]) => void) => {
      this.handlers.set(name, listener)
    }
    send = (channel: string, ...args: unknown[]) => {
      this.sent.push({ channel, args })
    }
  }
  class PetWin {
    options: Record<string, unknown>
    webContents = new Contents()
    titles: string[] = []
    closed?: () => void
    destroyed = false
    bounds = { x: 0, y: 0, width: 96, height: 104 }
    constructor(options: Record<string, unknown>) {
      this.options = options
      if (typeof options.title === 'string') this.titles.push(options.title)
      windows.push(this)
    }
    setAlwaysOnTop = vi.fn()
    setVisibleOnAllWorkspaces = vi.fn()
    setTitle = vi.fn((title: string) => {
      this.titles.push(title)
    })
    on = (name: string, listener: () => void) => {
      if (name === 'closed') this.closed = listener
    }
    isDestroyed = () => this.destroyed
    destroy = () => {
      this.destroyed = true
      this.closed?.()
    }
    hide = vi.fn()
    showInactive = vi.fn()
    setBounds = vi.fn()
    getBounds = () => this.bounds
  }
  const windows: PetWin[] = []
  const loads: string[] = []
  const area = { x: 0, y: 0, width: 1440, height: 900 }
  return {
    windows,
    loads,
    api: {
      app: { getPath: () => '/tmp/conduit-test' },
      BrowserWindow: PetWin,
      Menu: { buildFromTemplate: () => ({ popup: () => {} }) },
      screen: {
        getDisplayMatching: () => ({ workArea: area }),
        getDisplayNearestPoint: () => ({ workArea: area })
      },
      shell: { openExternal: () => Promise.resolve() }
    }
  }
})
vi.mock('electron', () => electron.api)

import { PetWindows } from '../src/main/petWindows'

const host = 'https://hermes-a.example'

const area = { x: 0, y: 0, width: 1440, height: 900 }

describe('a popped-out pet’s window', () => {
  it('opens on its bot’s page, whatever its name holds', () => {
    expect(petWindowProfile(petWindowHash('Furina'))).toBe('Furina')
    expect(petWindowProfile(petWindowHash('a b/ç'))).toBe('a b/ç')
    expect(petWindowProfile('#quick')).toBeNull()
    expect(petWindowProfile('#pet=%E0%A4%A')).toBeNull()
  })

  it('keeps the pet standing still as its bubble opens above it', () => {
    const was = { x: 100, y: 500, width: 80, height: 90 }
    expect(anchoredBounds(was, { width: 220, height: 140 }, area)).toEqual({ x: 30, y: 450, width: 220, height: 140 })
  })

  it('stays on the screen', () => {
    expect(keptOn({ x: -40, y: 880, width: 80, height: 90 }, area)).toEqual({ x: 0, y: 810, width: 80, height: 90 })
    expect(droppedBounds({ x: 1430, y: 10 }, { width: 80, height: 90 }, area)).toEqual({ x: 1360, y: 0, width: 80, height: 90 })
  })

  it('goes back in when dropped over the main window', () => {
    expect(inside({ x: 10, y: 10 }, { x: 0, y: 0, width: 100, height: 100 })).toBe(true)
    expect(inside({ x: 100, y: 10 }, { x: 0, y: 0, width: 100, height: 100 })).toBe(false)
  })

  it('pops out only when let go past the window’s edge', () => {
    const view = { width: 1000, height: 700 }
    expect(popsOut({ x: 500, y: 300 }, view)).toBe(false)
    expect(popsOut({ x: 1005, y: 300 }, view)).toBe(false)
    expect(popsOut({ x: 1020, y: 300 }, view)).toBe(true)
    expect(popsOut({ x: 500, y: -20 }, view)).toBe(true)
  })

  it('keeps each bot once', () => {
    expect(keptPetsOut(['Furina', 'furina', '', 3, 'Nahida'])).toEqual(['Furina', 'Nahida'])
    expect(keptPetsOut('Furina')).toEqual([])
  })
})

describe('a popped-out pet’s main-process window', () => {
  beforeEach(() => {
    electron.windows.length = 0
    electron.loads.length = 0
  })

  function make() {
    return new PetWindows({
      preload: '/preload.js',
      load: (_window, hash) => electron.loads.push(hash),
      mainWindow: () => null,
      tell: vi.fn(),
      ask: vi.fn(),
      toggleApp: vi.fn()
    })
  }

  it('reuses its page when the same bot is still out, re-titling only when the bot’s name changes', () => {
    const petWindows = make()
    const first = { profile: 'default', botTitle: 'Hermes A', host, activity: {}, needs: 0 }
    petWindows.set([first])
    expect(electron.windows).toHaveLength(1)
    expect(electron.loads).toEqual(['#pet=default'])
    const window = electron.windows[0]!
    expect(window.titles).toEqual(['Hermes A’s pet'])
    petWindows.set([{ ...first, activity: { running: true } }])
    expect(window.titles).toEqual(['Hermes A’s pet'])
    expect(window.webContents.sent).toEqual([{ channel: IPC.petWindowState, args: [{ ...first, activity: { running: true } }] }])
  })

  it('tells the reused window which dashboard is shown now, and re-titles it for the new bot name', () => {
    const petWindows = make()
    const first = { profile: 'default', botTitle: 'Hermes A', host: 'https://a.example', activity: {}, needs: 0 }
    petWindows.set([first])
    const second = { ...first, botTitle: 'Hermes B', host: 'https://b.example', activity: { running: true } }
    petWindows.set([second])
    expect(electron.windows).toHaveLength(1)
    expect(electron.loads).toEqual(['#pet=default'])
    const window = electron.windows[0]!
    expect(window.titles).toEqual(['Hermes A’s pet', 'Hermes B’s pet'])
    expect(window.webContents.sent.at(-1)).toEqual({ channel: IPC.petWindowState, args: [second] })
  })

  it('hides a petless window for a host switch and anchors the next pet where it stood, not at its saved place', () => {
    const petWindows = make()
    const pet = { profile: 'default', botTitle: 'Hermes A', host, activity: {}, needs: 0 }
    petWindows.set([pet])
    const window = electron.windows[0]!
    petWindows.size(window.webContents as never, { width: 80, height: 90 })
    expect(window.showInactive).toHaveBeenCalledTimes(1)
    // The window stands where its pet was dropped; the new dashboard's pet is measured wider (a bubble).
    window.bounds = { x: 300, y: 500, width: 80, height: 90 }
    petWindows.size(window.webContents as never, null)
    expect(window.hide).toHaveBeenCalledTimes(1)
    petWindows.size(window.webContents as never, { width: 120, height: 90 })
    expect(window.showInactive).toHaveBeenCalledTimes(2)
    expect(window.setBounds).toHaveBeenLastCalledWith({ x: 280, y: 500, width: 120, height: 90 })
  })
})

describe('what each popped-out pet hears', () => {
  const bots = [
    { name: 'default', title: 'Hermes' },
    { name: 'furina', title: 'Furina' },
    { name: 'nahida', title: 'Nahida' }
  ]
  const shown = { profile: 'furina', running: true, doing: 'Thinking…', failed: false, requests: 1 }

  it('takes the chat on screen’s turn live and every other bot’s from the plugin', () => {
    const list = petsOutList({
      out: ['Furina', 'nahida'],
      host,
      bots,
      answering: new Map([['nahida', 'Running a command']]),
      waiting: [{ profile: 'nahida' }, { profile: 'nahida' }],
      shown
    })
    expect(list).toEqual([
      { profile: 'furina', botTitle: 'Furina', host, activity: { running: true, doing: 'Thinking…', needsYou: true, failed: false }, needs: 1 },
      { profile: 'nahida', botTitle: 'Nahida', host, activity: { running: true, doing: 'Running a command', needsYou: true, failed: false }, needs: 2 }
    ])
  })

  it('leaves out a bot no longer on the dashboard, and an idle bot is idle', () => {
    const list = petsOutList({ out: ['zhongli', 'default'], host, bots, answering: new Map(), waiting: [{}], shown })
    expect(list).toEqual([{ profile: 'default', botTitle: 'Hermes', host, activity: { running: false, doing: null, needsYou: true, failed: false }, needs: 1 }])
  })
})

describe('Quick Ask from a pet', () => {
  const bots = [
    { name: 'default', isDefault: true },
    { name: 'Furina', isDefault: false }
  ]

  it('asks the pet’s bot, with no project', () => {
    expect(aimedPlace({}, 'furina', bots)).toEqual({ profile: 'Furina' })
    expect(aimedPlace({ profile: 'Furina', folder: '/x' }, 'default', bots)).toEqual({})
  })

  it('changes nothing when it already asks that bot', () => {
    expect(aimedPlace({ profile: 'Furina', folder: '/x' }, 'furina', bots)).toBeNull()
    expect(aimedPlace({}, 'default', bots)).toBeNull()
  })
})

describe('what a bot says through its pet', () => {
  it('lasts as long as the bot asked, from when it was first read here', async () => {
    const { saidLine, petSaidPath } = await import('../src/renderer/src/state/petSaid')
    expect(saidLine({ said: { id: 'a', text: ' On it ', tone: 'wait', at: 5000, until: 5020 } }, 1000)).toEqual({ id: 'a', text: 'On it', tone: 'wait', until: 21000 })
    expect(saidLine({ said: { id: 'a', text: 'Hi', tone: 'loud', at: 0, until: 1000 } }, 0)).toEqual({ id: 'a', text: 'Hi', until: 120000 })
    expect(saidLine({ said: null }, 0)).toBeNull()
    expect(saidLine({ said: { id: 'a', text: '', at: 0, until: 10 } }, 0)).toBeNull()
    expect(saidLine({ said: { id: 'a', text: 'x', at: 10, until: 10 } }, 0)).toBeNull()
    expect(petSaidPath('default')).toBe('/api/plugins/conduit_push/pet-said')
    expect(petSaidPath('Furina Bot')).toBe('/api/plugins/conduit_push/pet-said?profile=Furina%20Bot')
    // Cut by characters, so an emoji at the end stays whole, one of several code points too.
    const long = 'a'.repeat(139) + '🐼🐼'
    expect(saidLine({ said: { id: 'a', text: long, at: 0, until: 10 } }, 0)?.text).toBe('a'.repeat(139) + '🐼')
    const family = 'a'.repeat(139) + '👨‍👩‍👧👍🏻'
    expect(saidLine({ said: { id: 'a', text: family, at: 0, until: 10 } }, 0)?.text).toBe('a'.repeat(139) + '👨‍👩‍👧')
  })

  it('asks each bot once, by the name as it spells it', async () => {
    const { petSaidAsks } = await import('../src/renderer/src/state/petSaid')
    expect(petSaidAsks(['Furina Bot', 'furina bot', '', 'Zhongli'])).toEqual([
      ['default', 'default'],
      ['furina bot', 'Furina Bot'],
      ['zhongli', 'Zhongli']
    ])
  })

  it('asks only for the pets out whose bots are on the dashboard on screen', () => {
    expect(petsOutOn(['Furina', 'zhongli', 'default'], [{ name: 'furina' }, { name: '' }])).toEqual(['furina', 'default'])
    expect(petsOutOn(['furina'], null)).toEqual([])
  })

  it('reaches a popped-out pet', () => {
    const said = new Map([['furina', { id: 'a', text: 'On it', until: 10 }]])
    const [pet] = petsOutList({
      out: ['furina'],
      host,
      bots: [{ name: 'Furina', title: 'Furina' }],
      answering: new Map(),
      waiting: [],
      shown: { profile: 'default', running: false, doing: null, failed: false, requests: 0 },
      said
    })
    expect(pet!.said).toEqual({ id: 'a', text: 'On it', until: 10 })
  })
})
