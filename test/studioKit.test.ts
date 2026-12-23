import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { expect, it } from 'vitest'
import { KIT_SOURCE } from '../src/main/studio/kit'

// Run the emitted scene hook itself. One visible target moves 10px per second.
// Draw completion and the two paint ticks are deliberately independent.
const source = ts.transpileModule(KIT_SOURCE, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
const flush = () => new Promise<void>(resolve => setImmediate(resolve))

function scene() {
  const replies: { studio: string; id?: number; t?: number; list?: { box: number[] }[] }[] = []
  const ticks: (() => void)[] = []
  const drawn: number[] = []
  let left = 0
  const target = {
    id: 'dot',
    getBoundingClientRect: () => ({ x: left, y: 2, width: 8, height: 8, left, right: left + 8, top: 2, bottom: 10 })
  }
  const listeners = new Map<string, (event: unknown) => void>()
  const w = {} as { __studio: { seek: (t: number) => Promise<number>; time: () => number } }
  const api = {} as { attachStudio: (o: { dur: number; seek: (t: number) => unknown }) => void }
  runInNewContext(source, {
    exports: api, window: w, Promise, parent: { postMessage: (m: typeof replies[number]) => replies.push(m) },
    document: { querySelectorAll: () => [target] }, getComputedStyle: () => ({}), innerWidth: 320, innerHeight: 180,
    requestAnimationFrame: (cb: () => void) => ticks.push(cb), performance: { now: () => 0 },
    addEventListener: (k: string, fn: (event: unknown) => void) => listeners.set(k, fn),
    removeEventListener: (k: string) => listeners.delete(k)
  })
  let release!: () => void
  let fail!: (reason: Error) => void
  const pending = new Promise<void>((resolve, reject) => { release = resolve; fail = reject })
  const attach = () => api.attachStudio({
    dur: 12,
    seek(t) {
      drawn.push(t)
      if (drawn.length === 1) return pending.then(() => { left = 10 * t })
      left = 10 * t
      // A timeline can be thenable without being a Promise. Never wait for playback to finish.
      return { then: () => {} }
    }
  })
  attach()
  const send = async (studioCmd: string, t?: number, id?: number) => {
    listeners.get('message')!({ data: { studioCmd, t, id } })
    await flush()
  }
  const tick = async () => {
    for (const cb of ticks.splice(0)) cb()
    await flush()
  }
  const paint = async () => { release(); await flush(); await tick(); await tick() }
  return { replies, drawn, attach, send, tick, paint, release, fail, w }
}

it('measures the current hold after a slow previous seek has finished drawing', async () => {
  const s = scene()
  await s.send('seek', 1, 10)
  await s.send('objects', 4, 11)
  await s.paint()
  expect(s.replies.find(m => m.id === 11)).toMatchObject({ studio: 'objects', t: 4, list: [{ box: [40, 2, 8, 8] }] })
  expect(s.replies.some(m => m.id === 10)).toBe(false)
})

it('skips superseded holds even when two requests name the same time', async () => {
  const s = scene()
  await s.send('objects', 1, 20)
  await s.send('objects', 5, 21)
  await s.send('objects', 5, 22)
  await s.paint()
  expect(s.replies.filter(m => m.studio === 'objects').map(m => m.id)).toEqual([22])
  expect(s.drawn).toEqual([1, 5])
})

it('keeps a late playback draw from moving the target under a hold', async () => {
  const s = scene()
  await s.send('play')
  await s.tick()
  await s.send('pause')
  await s.send('objects', 3, 30)
  await s.paint()
  expect(s.replies.at(-1)).toMatchObject({ studio: 'objects', id: 30, t: 3, list: [{ box: [30, 2, 8, 8] }] })
  expect(s.replies.filter(m => m.studio === 'time')).toHaveLength(1)
})

it('retires the old listener and its pending draw when the hook is attached again', async () => {
  const s = scene()
  await s.send('objects', 2, 40)
  s.attach()
  await s.send('objects', 6, 41)
  await s.paint()
  expect(s.replies.filter(m => m.studio === 'objects')).toMatchObject([{ id: 41, t: 6, list: [{ box: [60, 2, 8, 8] }] }])
})

it('keeps the renderer seek contract, clamping times and waiting for both paint ticks', async () => {
  const s = scene()
  const first = s.w.__studio.seek(-1)
  await s.paint()
  expect(await first).toBe(0)
  let done = false
  const last = s.w.__studio.seek(14).then(t => { done = true; return t })
  await flush()
  await s.tick()
  expect(done).toBe(false)
  await s.tick()
  expect(await last).toBe(12)
  expect(s.w.__studio.time()).toBe(12)
  expect(s.drawn).toEqual([0, 12])
})

it('drops a reply superseded between paint ticks and acknowledges the new seek once', async () => {
  const s = scene()
  await s.send('objects', 1, 50)
  s.release()
  await flush()
  await s.tick()
  await s.send('seek', 2, 51)
  await s.tick()
  await s.tick()
  expect(s.replies.slice(1)).toEqual([{ studio: 'time', t: 2, playing: false, id: 51 }])
})

it.each([true, false])('recovers after a draw fails and reports only a current error (superseded: %s)', async superseded => {
  const s = scene()
  await s.send('objects', 1, 60)
  if (superseded) await s.send('objects', 3, 61)
  s.fail(new Error('draw failed'))
  await flush()
  if (!superseded) await s.send('objects', 3, 61)
  await s.tick()
  await s.tick()
  expect(s.replies.filter(m => m.studio === 'error')).toHaveLength(superseded ? 0 : 1)
  expect(s.replies.filter(m => m.studio === 'objects')).toMatchObject([{ id: 61, t: 3, list: [{ box: [30, 2, 8, 8] }] }])
})

it('plays from a pending seek and stops reporting frames on pause', async () => {
  const s = scene()
  await s.send('seek', 7, 70)
  await s.send('play')
  await s.tick()
  s.release()
  await flush()
  await s.send('pause')
  await s.tick()
  expect(s.replies.slice(1)).toEqual([{ studio: 'time', t: 7, playing: true }, { studio: 'time', t: 7, playing: false }])
})
