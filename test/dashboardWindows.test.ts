import { describe, expect, it } from 'vitest'
import {
  dashboardWindowFor,
  dashboardWindowHash,
  dashboardWindowHost,
  dashboardWindowsDue,
  dashboardWindowsForNextLaunch,
  keptWaitsCounted,
  readDashboardReopen,
  windowsWaiting
} from '../src/shared/dashboardWindows'
import { MAX_KEPT } from '../src/main/keptHosts'
import strings from '../src/shared/strings.json'

describe('dashboard windows', () => {
  it('names its Hermes in the page hash, and reads it back', () => {
    const url = 'https://hermes.example:9119/sub?x=1'
    expect(dashboardWindowHost(dashboardWindowHash(url))).toBe(url)
    expect(dashboardWindowHost('#chat=%7B%7D')).toBeNull()
    expect(dashboardWindowHost('#dashboard=javascript%3Aalert(1)')).toBeNull()
    expect(dashboardWindowHost('#dashboard=%E0%A4%A')).toBeNull()
    expect(dashboardWindowHost('')).toBeNull()
  })

  it('opens the main window for the one on screen, brings back one it has, and opens only saved ones', () => {
    const at = { shown: 'https://a.example', open: ['https://b.example'], saved: ['https://a.example', 'https://b.example', 'https://c.example'] }
    expect(dashboardWindowFor('https://a.example', at)).toBe('main')
    expect(dashboardWindowFor('https://b.example', at)).toBe('existing')
    expect(dashboardWindowFor('https://c.example', at)).toBe('new')
    expect(dashboardWindowFor('https://d.example', at)).toBeNull()
  })

  it('reads the reopen list: each http(s) Hermes once, with a good place, up to the cap', () => {
    const place = { x: 10, y: 20, width: 900, height: 600, maximized: true }
    const read = readDashboardReopen(
      [
        { url: 'https://a.example', place },
        { url: 'https://a.example' },
        { url: 'file:///etc/passwd' },
        { url: 'https://b.example', place: { x: 'no' } },
        null,
        'https://c.example',
        { url: 'https://c.example' }
      ],
      2
    )
    expect(read).toEqual([{ url: 'https://a.example', place }, { url: 'https://b.example' }])
    expect(readDashboardReopen({ url: 'https://a.example' }, 5)).toEqual([])
  })

  it('keeps the windows open now, then the ones not reopened yet while their Hermes is saved', () => {
    const open = [{ url: 'https://a.example', place: { x: 0, y: 0, width: 800, height: 600, maximized: false } }]
    const waiting = [{ url: 'https://a.example' }, { url: 'https://b.example' }, { url: 'https://gone.example' }]
    expect(dashboardWindowsForNextLaunch(open, waiting, ['https://a.example', 'https://b.example'], MAX_KEPT)).toEqual([open[0], { url: 'https://b.example' }])
    expect(dashboardWindowsForNextLaunch(open, waiting, ['https://a.example', 'https://b.example'], 1)).toEqual([open[0]])
  })

  it('reopens each saved Hermes but the one the main window shows', () => {
    const waiting = [{ url: 'https://a.example' }, { url: 'https://b.example' }, { url: 'https://gone.example' }]
    expect(dashboardWindowsDue(waiting, 'https://a.example', ['https://a.example', 'https://b.example'])).toEqual([{ url: 'https://b.example' }])
  })

  it('adds each window’s waits to the tray and badge, but not a Hermes the main window counts already', () => {
    const counts = [
      { host: 'https://a.example', waiting: 2, badge: 3 },
      { host: 'https://b.example', waiting: 1, badge: 1 },
      { host: 'https://c.example', waiting: 4, badge: 5 }
    ]
    expect(windowsWaiting(counts, ['https://b.example'])).toEqual({ waiting: 6, badge: 8 })
    expect(windowsWaiting([], [])).toEqual({ waiting: 0, badge: 0 })
  })

  it('says “twelve” where the cap is written, the window on screen and the eleven kept beside it', () => {
    expect(MAX_KEPT + 1).toBe(12)
    const capped = Object.keys(strings).filter(key => /up to twelve/.test(key))
    expect(capped.length).toBeGreaterThanOrEqual(2)
  })

  it('counts a kept Hermes in the main window only while it is live, the rule the tray sum shares', () => {
    expect(keptWaitsCounted('live')).toBe(true)
    for (const state of ['connecting', 'down', 'signIn'] as const) expect(keptWaitsCounted(state)).toBe(false)
  })
})
