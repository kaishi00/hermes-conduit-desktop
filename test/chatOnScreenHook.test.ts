// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHook, settle } from './hookHarness'
import { ASK_AGAIN_MS, ASK_GIVE_UP_MS, CHAT_ON_SCREEN_CAPABILITY, CHAT_ON_SCREEN_PATH, useChatOnScreen } from '../src/renderer/src/state/chatOnScreen'

type Props = { running: boolean; watched?: () => Promise<boolean>; shown?: boolean }
let puts: { path: string; body: Record<string, unknown> }[] = []
let capabilities: string[] = []
let asks = 0

beforeEach(() => {
  puts = []
  asks = 0
  capabilities = [CHAT_ON_SCREEN_CAPABILITY]
  ;(window as unknown as { conduit: unknown }).conduit = {
    platform: 'darwin',
    httpOutcome: (method: string, path: string, body: Record<string, unknown>) => {
      if (method === 'PUT' && path.startsWith(CHAT_ON_SCREEN_PATH)) puts.push({ path, body })
      else asks++
      return Promise.resolve({ ok: true, result: { version: '1', capabilities } })
    }
  }
  // Someone just used the window.
  window.dispatchEvent(new KeyboardEvent('keydown'))
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

async function flush() {
  for (let i = 0; i < 6; i++) await settle()
}

const HOST = 'http://a.test'
const hook = (props: Props) =>
  renderHook((p: Props) => useChatOnScreen('atlas', ['rt-1'], p.running, p.shown ?? true, true, HOST, p.watched), props)

describe('chat on screen in a window', () => {
  it("holds a docked chat only while the main window says it's watched, and starts each turn from a fresh answer", async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
    let watched = true
    const ask = () => Promise.resolve(watched)
    const h = hook({ running: false, watched: ask })
    // The window starts listening for use once mounted; then someone types and a turn starts.
    window.dispatchEvent(new KeyboardEvent('keydown'))
    h.rerender({ running: true, watched: ask })
    await flush()
    expect(puts.map(p => p.body.hold_s)).toEqual([90])
    expect(puts[0]!.path).toBe(`${CHAT_ON_SCREEN_PATH}?profile=atlas`)

    // The turn ends: its last hold runs out on its own, so the reply's hooks still find it.
    h.rerender({ running: false, watched: ask })
    await flush()
    expect(puts.map(p => p.body.hold_s)).toEqual([90])

    // The main window goes behind: the next answer lets the hold go, and the next turn holds nothing.
    watched = false
    await vi.advanceTimersByTimeAsync(5_000)
    await flush()
    h.rerender({ running: true, watched: ask })
    await flush()
    expect(puts.map(p => p.body.hold_s)).toEqual([90, 0])
    h.unmount()
  })

  it('starts from a fresh answer when its pane is shown again', async () => {
    let watched = true
    const ask = () => Promise.resolve(watched)
    const h = hook({ running: false, watched: ask })
    window.dispatchEvent(new KeyboardEvent('keydown'))
    await flush()
    // Hidden, then shown again with the main window behind: the last yes isn't used.
    h.rerender({ running: false, watched: ask, shown: false })
    await flush()
    watched = false
    let resolve: (v: boolean) => void = () => undefined
    const pending = () => new Promise<boolean>(r => (resolve = r))
    h.rerender({ running: true, watched: pending, shown: true })
    await flush()
    expect(puts).toEqual([])
    resolve(false)
    await flush()
    expect(puts).toEqual([])
    h.unmount()
  })

  it("asks a plugin that didn't take reports again after a while", async () => {
    capabilities = []
    let now = 1_000_000
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    window.dispatchEvent(new KeyboardEvent('keydown'))
    const h = hook({ running: true })
    await flush()
    expect(puts).toEqual([])
    const asked = asks

    // Updated on the host while the window stays open.
    capabilities = [CHAT_ON_SCREEN_CAPABILITY]
    h.rerender({ running: false })
    h.rerender({ running: true })
    await settle()
    expect(asks).toBe(asked)
    expect(puts).toEqual([])

    now += ASK_AGAIN_MS + 1
    window.dispatchEvent(new KeyboardEvent('keydown'))
    h.rerender({ running: false })
    h.rerender({ running: true })
    await flush()
    expect(puts.map(p => p.body.hold_s)).toEqual([90])
    h.unmount()
  })

  it('asks at a turn start without waiting for the next poll', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
    let watched = false
    const ask = () => Promise.resolve(watched)
    const h = hook({ running: false, watched: ask })
    window.dispatchEvent(new KeyboardEvent('keydown'))
    await flush()
    watched = true
    await flush()
    expect(puts).toEqual([])
    h.rerender({ running: true, watched: ask })
    await flush()
    expect(puts.map(p => p.body.hold_s)).toEqual([90])
    h.unmount()
  })

  it('replaces a pending ask when a turn starts', async () => {
    const answers: ((v: boolean) => void)[] = []
    let calls = 0
    const ask = () => new Promise<boolean>(resolve => {
      answers.push(resolve)
      calls++
    })
    const h = hook({ running: false, watched: ask })
    window.dispatchEvent(new KeyboardEvent('keydown'))
    await flush()
    expect(calls).toBe(1)
    // The first ask is still pending when the turn starts; its late answer must not win.
    h.rerender({ running: true, watched: ask })
    await flush()
    expect(calls).toBe(2)
    answers[1]!(true)
    await flush()
    expect(puts.map(p => p.body.hold_s)).toEqual([90])
    answers[0]!(false)
    await flush()
    expect(puts.map(p => p.body.hold_s)).toEqual([90])
    h.unmount()
  })

  it('asks again after a watched() that throws synchronously', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
    let calls = 0
    const ask = () => {
      calls++
      if (calls === 1) throw new Error('probe failed before returning a promise')
      return Promise.resolve(true)
    }
    let h: ReturnType<typeof hook> | undefined
    expect(() => {
      h = hook({ running: false, watched: ask })
    }).not.toThrow()
    window.dispatchEvent(new KeyboardEvent('keydown'))
    await flush()
    expect(calls).toBe(1)
    await vi.advanceTimersByTimeAsync(5_000)
    await flush()
    expect(calls).toBe(2)
    h!.unmount()
  })

  it('asks once when a docked chat mounts during a running turn', async () => {
    let calls = 0
    const ask = () => {
      calls++
      return Promise.resolve(true)
    }
    const h = hook({ running: true, watched: ask })
    window.dispatchEvent(new KeyboardEvent('keydown'))
    await flush()
    expect(calls).toBe(1)
    expect(puts.map(p => p.body.hold_s)).toEqual([90])
    h.unmount()
  })

  it('lets the next poll ask after an urgent ask never answers', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
    let calls = 0
    const ask = () => {
      calls++
      return new Promise<boolean>(() => undefined)
    }
    const h = hook({ running: false, watched: ask })
    window.dispatchEvent(new KeyboardEvent('keydown'))
    await flush()
    expect(calls).toBe(1)
    // A turn starts; its ask is the newest and never settles.
    h.rerender({ running: true, watched: ask })
    await flush()
    expect(calls).toBe(2)
    await vi.advanceTimersByTimeAsync(ASK_GIVE_UP_MS + 5_000)
    await flush()
    expect(calls).toBe(3)
    h.unmount()
  })
})

type Routed = { host: string; method: string; path: string; body?: Record<string, unknown> }

/**
 * main's ipcMain.handle(IPC.http): a call pinned to a host is refused once another dashboard is shown (pinnedHostMatches,
 * issue 1024); an unpinned one goes to whatever is shown when it dispatches. The first `hold 90` is left in flight so a
 * test can switch dashboards while it hangs.
 */
function routeTo(shown: () => string, log: Routed[]) {
  let stalled: (() => void) | null = null
  const httpOutcome = (method: string, path: string, body?: Record<string, unknown>, _timeout?: unknown, pinned?: unknown) => {
    if (typeof pinned === 'string' && pinned !== shown()) return Promise.resolve({ ok: false, error: 'That Hermes is no longer shown.' })
    log.push({ host: shown(), method, path, body })
    if (method === 'GET') return Promise.resolve({ ok: true, result: { version: '1', capabilities: [CHAT_ON_SCREEN_CAPABILITY] } })
    if (method === 'PUT' && body?.hold_s === 90 && !stalled)
      return new Promise(resolve => {
        stalled = () => resolve({ ok: true, result: {} })
      })
    return Promise.resolve({ ok: true, result: {} })
  }
  return { httpOutcome, unstall: () => stalled!() }
}

describe('chat on screen across a dashboard switch', () => {
  const HOST_A = 'http://a.test'
  const HOST_B = 'http://b.test'

  it("refuses the departed host's release instead of landing it on the newly shown host", async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
    let shown = HOST_A
    const log: Routed[] = []
    const { httpOutcome, unstall } = routeTo(() => shown, log)
    ;(window as unknown as { conduit: unknown }).conduit = { platform: 'darwin', httpOutcome }
    window.dispatchEvent(new KeyboardEvent('keydown'))
    // A turn runs in the chat on screen on dashboard A: its holder's first hold stalls in flight.
    const a = renderHook((p: { running: boolean }) => useChatOnScreen('atlas', ['rt-A'], p.running, true, true, HOST_A), { running: false })
    window.dispatchEvent(new KeyboardEvent('keydown'))
    a.rerender({ running: true })
    await flush()
    expect(log.map(c => [c.host, c.method, c.body?.hold_s])).toEqual([[HOST_A, 'GET', undefined], [HOST_A, 'PUT', 90]])
    // The user switches the shown dashboard to B; A's window goes, so its release queues behind the stalled hold.
    shown = HOST_B
    a.unmount()
    // B's own window holds the chat now on screen there.
    const b = renderHook((p: { running: boolean }) => useChatOnScreen('atlas', ['rt-B'], p.running, true, true, HOST_B), { running: false })
    window.dispatchEvent(new KeyboardEvent('keydown'))
    b.rerender({ running: true })
    await flush()
    expect(log.filter(c => c.method === 'PUT').map(c => [c.host, c.body?.hold_s])).toEqual([[HOST_A, 90], [HOST_B, 90]])
    // A's stalled hold ends; its queued release dispatches while B is shown.
    unstall()
    await flush()
    // Pinned to A, main refuses it: B's hold is left alone, and the departed host's suppression runs out by itself.
    expect(log.filter(c => c.method === 'PUT').map(c => [c.host, c.body?.hold_s])).toEqual([[HOST_A, 90], [HOST_B, 90]])
    expect(log.some(c => c.body?.hold_s === 0)).toBe(false)
    b.unmount()
  })

  it('CONTROL: with no switch, the release reaches the host it was meant for', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
    const shown = HOST_A
    const log: Routed[] = []
    const { httpOutcome, unstall } = routeTo(() => shown, log)
    ;(window as unknown as { conduit: unknown }).conduit = { platform: 'darwin', httpOutcome }
    window.dispatchEvent(new KeyboardEvent('keydown'))
    const a = renderHook((p: { running: boolean }) => useChatOnScreen('atlas', ['rt-A'], p.running, true, true, HOST_A), { running: false })
    window.dispatchEvent(new KeyboardEvent('keydown'))
    a.rerender({ running: true })
    await flush()
    a.unmount()
    unstall()
    await flush()
    expect(log.filter(c => c.method === 'PUT').map(c => [c.host, c.body?.hold_s])).toEqual([[HOST_A, 90], [HOST_A, 0]])
  })
})
