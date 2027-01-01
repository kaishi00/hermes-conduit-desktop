// @vitest-environment happy-dom
import { act, createElement, StrictMode, type ComponentType, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { PANEL_CLOSE_MS, PANEL_OPEN_MS, panelKeyframes, swapKeyframes, usePanelPresence, type PanelEdge } from '../src/renderer/src/state/panelMotion'

let PanelPresence: ComponentType<{ edge: PanelEdge; children?: ReactNode }>
beforeAll(async () => {
  // The node test tsconfig has no JSX; resolve the component the same way as the other render tests.
  const component = '../src/renderer/src/components/PanelMotion.tsx'
  ;({ PanelPresence } = (await import(/* @vite-ignore */ component)) as { PanelPresence: typeof PanelPresence })
})
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

type Fake = {
  keyframes: Keyframe[]
  options: KeyframeAnimationOptions
  onfinish: (() => void) | null
  cancel: () => void
  cancelled: boolean
  playState: AnimationPlayState
  reverse: () => void
  reversed: boolean
  playbackRate: number
  pause: () => void
  play: () => void
  paused: boolean
  /** How far its easing has carried it, as the browser's computed timing would say. */
  progress: number | null
  effect: { target: Element; updateTiming: (timing: OptionalEffectTiming) => void; getComputedTiming: () => ComputedEffectTiming }
}
/** Plays a fake animation to its end, as the browser would. */
const finish = (fake: Fake) => {
  fake.playState = 'finished'
  fake.onfinish?.()
}
let started: Fake[] = []
let still = false
const realAnimate = Element.prototype.animate
const realRect = Element.prototype.getBoundingClientRect
/** Panels' widths by their data-name; happy-dom lays nothing out. */
let widths: Record<string, number> = {}
/** The panels being watched for their width, as a ResizeObserver would; `resized()` tells them all. */
let observers: { callback: ResizeObserverCallback; targets: Element[]; on: boolean }[] = []
const resized = () => act(() => observers.filter(o => o.on).forEach(o => o.callback([], {} as ResizeObserver)))
const realResizeObserver = globalThis.ResizeObserver
const realMatchMedia = window.matchMedia

beforeEach(() => {
  vi.useFakeTimers()
  started = []
  still = false
  widths = {}
  observers = []
  globalThis.ResizeObserver = class {
    entry: (typeof observers)[number]
    constructor(callback: ResizeObserverCallback) {
      this.entry = { callback, targets: [], on: true }
      observers.push(this.entry)
    }
    observe(target: Element) {
      this.entry.targets.push(target)
    }
    unobserve() {}
    disconnect() {
      this.entry.on = false
    }
  } as unknown as typeof ResizeObserver
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const width = widths[this.getAttribute('data-name') ?? ''] ?? 0
    return { width, height: 0, x: 0, y: 0, top: 0, left: 0, right: width, bottom: 0, toJSON() {} } as DOMRect
  }
  Element.prototype.animate = function (this: Element, keyframes: Keyframe[], options: KeyframeAnimationOptions) {
    const target = this
    const fake: Fake = {
      keyframes,
      options,
      onfinish: null,
      cancelled: false,
      cancel: () => {
        fake.cancelled = true
        fake.playState = 'idle'
      },
      playState: 'running',
      reversed: false,
      playbackRate: 1,
      reverse: () => {
        fake.reversed = !fake.reversed
        fake.playbackRate = -fake.playbackRate
      },
      paused: false,
      pause: () => (fake.paused = true),
      play: () => (fake.paused = false),
      progress: null,
      effect: {
        target,
        updateTiming: timing => (fake.options = { ...fake.options, ...timing } as KeyframeAnimationOptions),
        getComputedTiming: () => ({ progress: fake.progress, direction: fake.options.direction ?? 'normal' }) as ComputedEffectTiming
      }
    }
    started.push(fake)
    return fake as unknown as Animation
  } as typeof Element.prototype.animate
  window.matchMedia = ((query: string) => ({
    matches: still && query.includes('reduce'),
    media: query,
    addEventListener() {},
    removeEventListener() {}
  })) as unknown as typeof window.matchMedia
})

afterEach(() => {
  for (const { root, host } of mounted.splice(0)) {
    act(() => root.unmount())
    host.remove()
  }
  Element.prototype.animate = realAnimate
  Element.prototype.getBoundingClientRect = realRect
  globalThis.ResizeObserver = realResizeObserver
  window.matchMedia = realMatchMedia
  vi.useRealTimers()
})

const mounted: { root: Root; host: HTMLElement }[] = []
function draw(edge: 'start' | 'end' | 'pop', first: ReactNode) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push({ root, host })
  const render = (children: ReactNode) => act(() => root.render(createElement(PanelPresence, { edge }, children)))
  render(first)
  return { host, render }
}
const panel = (name: string) => createElement('aside', { key: name, className: 'ws-panel', 'data-name': name }, name)

describe('panelKeyframes', () => {
  it('takes a trailing panel out of the row and past its edge', () => {
    const [from, to] = panelKeyframes('end', {
      width: 340,
      marginLeft: 0,
      marginRight: 12
    })
    expect(from).toMatchObject({
      marginLeft: '-352px',
      translate: '352px 0',
      clipPath: 'inset(0 352px 0 0)'
    })
    expect(to).toMatchObject({ marginLeft: '0px', translate: '0 0' })
  })

  it('takes a leading list out to the left, clipped at the rail', () => {
    const [from, to] = panelKeyframes('start', {
      width: 280,
      marginLeft: 0,
      marginRight: 0
    })
    expect(from).toMatchObject({
      marginRight: '-280px',
      translate: '-280px 0',
      clipPath: 'inset(0 0 0 280px)'
    })
    expect(to).toMatchObject({ marginRight: '0px', translate: '0 0' })
  })

  it('settles a sheet in with scale and translate, which add to its own transform', () => {
    const [from, to] = panelKeyframes('pop', {
      width: 400,
      marginLeft: 0,
      marginRight: 0
    })
    expect(from).toMatchObject({ opacity: 0, scale: '0.97' })
    expect(to).toMatchObject({ opacity: 1, scale: '1' })
    expect(from).not.toHaveProperty('transform')
  })
})

describe('PanelPresence', () => {
  it('shows a panel open when drawn without sliding it', () => {
    const { host } = draw('end', panel('Work'))
    expect(host.querySelector('[data-name="Work"]')).not.toBeNull()
    expect(started).toHaveLength(0)
  })

  it('slides a panel in when it opens', () => {
    const { host, render } = draw('end', null)
    render(panel('Work'))
    expect(host.querySelector('[data-name="Work"]')).not.toBeNull()
    expect(started).toHaveLength(1)
    expect(started[0].options.direction).toBe('normal')
  })

  it('fades the panel above chat in and out without moving it across the list', () => {
    const { host, render } = draw('end', null)
    const divider = document.createElement('div')
    divider.className = 'panel-height'
    host.appendChild(divider)
    const fade = [{ opacity: 0 }, { opacity: 1 }]
    render(panel('Work'))
    expect(started[0].keyframes).toEqual(fade)
    expect(started[0].options).toMatchObject({ direction: 'normal', duration: PANEL_OPEN_MS })
    act(() => finish(started[0]))
    render(null)
    expect(started[1].keyframes).toEqual(fade)
    expect(started[1].options).toMatchObject({ direction: 'reverse', duration: PANEL_CLOSE_MS })
    act(() => finish(started[1]))
    expect(host.querySelector('.ws-panel')).toBeNull()
  })

  it('holds a closing panel, inert, until its slide out ends', () => {
    const { host, render } = draw('end', panel('Work'))
    render(null)
    const holder = host.querySelector('.panel-motion')!
    expect(host.querySelector('[data-name="Work"]')).not.toBeNull()
    expect(holder.hasAttribute('inert')).toBe(true)
    expect(started).toHaveLength(1)
    expect(started[0].options.direction).toBe('reverse')
    act(() => finish(started[0]))
    expect(host.querySelector('[data-name="Work"]')).toBeNull()
    expect(holder.hasAttribute('inert')).toBe(false)
  })

  it('lets a closing panel go even when its slide never finishes', () => {
    const { host, render } = draw('end', panel('Work'))
    render(null)
    act(() => vi.advanceTimersByTime(PANEL_CLOSE_MS + 200))
    expect(host.querySelector('[data-name="Work"]')).toBeNull()
  })

  it("eases a swapped-in panel from the old one's width as its content fades in", () => {
    widths = { Browser: 560, Work: 340 }
    const { host, render } = draw('end', panel('Browser'))
    render(panel('Work'))
    expect(host.querySelector('[data-name="Work"]')).not.toBeNull()
    expect(host.querySelector('[data-name="Browser"]')).toBeNull()
    expect(started).toHaveLength(1)
    expect(started[0].effect.target).toBe(host.querySelector('[data-name="Work"]'))
    expect(started[0].keyframes).toEqual(swapKeyframes(560, 340))
    expect(started[0].keyframes[0]).toMatchObject({ width: '560px', opacity: 0 })
    expect(started[0].keyframes[2]).toMatchObject({ width: '340px', opacity: 1 })
    // It holds no pose once done: the panel's own width takes over.
    expect(started[0].options.fill).toBeUndefined()
  })

  it("doesn't ease a swap under Reduce Motion", () => {
    still = true
    widths = { Browser: 560, Work: 340 }
    const { render } = draw('end', panel('Browser'))
    render(panel('Work'))
    expect(started).toHaveLength(0)
  })

  it('closing mid-swap holds the swap where it is and slides the panel out from there', () => {
    widths = { Browser: 560, Work: 340 }
    const { host, render } = draw('end', panel('Browser'))
    render(panel('Work'))
    // Held partway, the Work panel is 450 wide: the close measures that, not its own 340 (desktop#870).
    widths.Work = 450
    resized()
    render(null)
    expect(started).toHaveLength(2)
    expect(started[0].paused).toBe(true)
    expect(started[0].cancelled).toBe(false)
    expect(started[1].options.direction).toBe('reverse')
    expect(started[1].keyframes).toEqual(panelKeyframes('end', { width: 450, marginLeft: 0, marginRight: 0 }))
    act(() => finish(started[1]))
    expect(host.querySelector('[data-name="Work"]')).toBeNull()
    // Let go, the next panel neither swaps nor keeps the old swap.
    render(panel('Files'))
    expect(started[0].cancelled).toBe(true)
  })

  it('reopening mid-close plays the rest of a held swap', () => {
    widths = { Browser: 560, Work: 340 }
    const { render } = draw('end', panel('Browser'))
    render(panel('Work'))
    render(null)
    render(panel('Work'))
    expect(started[0].paused).toBe(false)
    expect(started[0].cancelled).toBe(false)
  })

  it('a second swap starts from where the first had got to', () => {
    widths = { Browser: 560, Work: 340, Files: 360 }
    const { render } = draw('end', panel('Browser'))
    render(panel('Work'))
    // Partway through, the Work panel is 450 wide.
    widths.Work = 450
    resized()
    render(panel('Files'))
    expect(started).toHaveLength(2)
    expect(started[0].cancelled).toBe(true)
    expect(started[1].keyframes).toEqual(swapKeyframes(450, 360))
  })

  it('a swap while the panel slides open starts from the part of its column it had taken', () => {
    widths = { Browser: 560, Work: 340 }
    const { render } = draw('end', null)
    render(panel('Browser'))
    started[0].progress = 0.5
    render(panel('Work'))
    expect(started[0].cancelled).toBe(true)
    expect(started[1].keyframes).toEqual(swapKeyframes(280, 340))
  })

  it('a swap during a reopened close starts from the part of its column the turned slide gave back (desktop#870)', () => {
    widths = { Work: 340, Files: 360 }
    const { render } = draw('end', panel('Work'))
    render(null)
    render(panel('Work'))
    expect(started[0].reversed).toBe(true)
    started[0].progress = 0.5
    render(panel('Files'))
    expect(started[0].cancelled).toBe(true)
    expect(started[1].keyframes).toEqual(swapKeyframes(170, 360))
  })

  it("keeps watching the panel's width after StrictMode remounts it", () => {
    widths = { Browser: 560, Work: 340 }
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    mounted.push({ root, host })
    const render = (child: ReactNode) => act(() => root.render(createElement(StrictMode, null, createElement(PanelPresence, { edge: 'end' }, child))))
    render(panel('Browser'))
    expect(observers.some(o => o.on)).toBe(true)
    widths.Browser = 600
    resized()
    render(panel('Work'))
    expect(started.at(-1)!.keyframes).toEqual(swapKeyframes(600, 340))
  })

  it("doesn't ease a panel that opens after the last one closed", () => {
    widths = { Browser: 560, Work: 340 }
    const { render } = draw('end', panel('Browser'))
    render(null)
    act(() => finish(started[0]))
    render(panel('Work'))
    expect(started).toHaveLength(2)
    expect(started[1].options.direction).toBe('normal')
    expect(started[1].keyframes[0]).not.toHaveProperty('width')
  })

  it('turns a closing panel around where it is when it reopens', () => {
    const { host, render } = draw('end', panel('Work'))
    render(null)
    render(panel('Work'))
    expect(started).toHaveLength(1)
    expect(started[0].reversed).toBe(true)
    expect(started[0].cancelled).toBe(false)
    act(() => vi.advanceTimersByTime(PANEL_CLOSE_MS + 200))
    expect(host.querySelector('[data-name="Work"]')).not.toBeNull()
    // Back open, the turned slide drops its pose rather than holding it.
    act(() => finish(started[0]))
    expect(started[0].cancelled).toBe(true)
    expect(host.querySelector('[data-name="Work"]')).not.toBeNull()
  })

  it('closing again mid-turn turns the slide back out where it is, then lets the panel go', () => {
    const { host, render } = draw('end', panel('Work'))
    render(null)
    render(panel('Work'))
    render(null)
    expect(started).toHaveLength(1)
    expect(started[0].reversed).toBe(false)
    expect(started[0].cancelled).toBe(false)
    expect(host.querySelector('[data-name="Work"]')).not.toBeNull()
    act(() => finish(started[0]))
    expect(host.querySelector('[data-name="Work"]')).toBeNull()
  })

  it('closing mid-open turns the slide back and holds its closed end until the panel goes', () => {
    const { host, render } = draw('end', null)
    render(panel('Work'))
    render(null)
    expect(started).toHaveLength(1)
    expect(started[0].reversed).toBe(true)
    expect(started[0].options.fill).toBe('both')
    act(() => finish(started[0]))
    expect(host.querySelector('[data-name="Work"]')).toBeNull()
  })

  it('closing after the panel swapped mid-open slides the panel on screen, not the one swapped out', () => {
    const { host, render } = draw('end', null)
    render(createElement('aside', { key: 'work', 'data-name': 'Work' }, 'Work'))
    render(createElement('aside', { key: 'files', 'data-name': 'Files' }, 'Files'))
    render(null)
    // The open's slide stopped at the swap, the swap is held where it got to, and the close slides Files.
    expect(started).toHaveLength(3)
    expect(started[0].cancelled).toBe(true)
    expect(started[0].reversed).toBe(false)
    expect(started[1].paused).toBe(true)
    expect(started[2].effect.target).toBe(host.querySelector('[data-name="Files"]'))
    expect(started[2].options.direction).toBe('reverse')
    // The replacement's close lets the Files panel go (desktop#864).
    act(() => finish(started[2]))
    expect(host.querySelector('[data-name="Files"]')).toBeNull()
  })

  it('opens and closes at once under Reduce Motion', () => {
    still = true
    const { host, render } = draw('end', null)
    render(panel('Work'))
    render(null)
    expect(host.querySelector('[data-name="Work"]')).toBeNull()
    expect(started).toHaveLength(0)
  })

  it("fades a sheet's backdrop while the sheet on it settles", () => {
    const sheet = createElement('div', { className: 'shortcuts-backdrop' }, createElement('div', { className: 'shortcuts-sheet' }, 'Shortcuts'))
    const { render } = draw('pop', null)
    render(sheet)
    expect(started).toHaveLength(2)
    expect(started[0].keyframes[0]).toMatchObject({ scale: '0.97' })
    expect(started[0].keyframes[0]).not.toHaveProperty('opacity')
    expect(started[1].keyframes).toEqual([{ opacity: 0 }, { opacity: 1 }])
  })

  it("turns a sheet's settle around as well as its backdrop's fade", () => {
    const sheet = createElement('div', { className: 'shortcuts-backdrop' }, createElement('div', { className: 'shortcuts-sheet' }, 'Shortcuts'))
    const { host, render } = draw('pop', sheet)
    render(null)
    expect(started).toHaveLength(2)
    render(sheet)
    expect(started[0].reversed).toBe(true)
    expect(started[1].reversed).toBe(true)
    expect(host.querySelector('.shortcuts-sheet')).not.toBeNull()
  })

  it('lets a sheet go once both its fade and its settle finish', () => {
    const sheet = createElement('div', { className: 'shortcuts-backdrop' }, createElement('div', { className: 'shortcuts-sheet' }, 'Shortcuts'))
    const { host, render } = draw('pop', sheet)
    render(null)
    act(() => finish(started[0]))
    expect(host.querySelector('.shortcuts-sheet')).not.toBeNull()
    act(() => finish(started[1]))
    expect(host.querySelector('.shortcuts-sheet')).toBeNull()
  })

  it("doesn't slide a panel open on mount under StrictMode's second effect run", () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    mounted.push({ root, host })
    act(() => root.render(createElement(StrictMode, null, createElement(PanelPresence, { edge: 'end' }, panel('Work')))))
    expect(started).toHaveLength(0)
  })
})

describe('usePanelPresence on a kept list', () => {
  // The lists' keeper only hides, so the same element comes back on the next open.
  function Keeper({ shown }: { shown: boolean }) {
    const motion = usePanelPresence(shown, 'start')
    return createElement('div', { ref: motion.holder, hidden: !motion.present }, createElement('section', { 'data-name': 'list' }))
  }

  it("doesn't fade or resize a list when its keeper's content changes (Projects)", () => {
    widths = { list: 332, projects: 280 }
    function Lists({ projects }: { projects: boolean }) {
      const motion = usePanelPresence(true, 'start')
      return createElement('div', { ref: motion.holder }, createElement('section', { key: String(projects), 'data-name': projects ? 'projects' : 'list' }))
    }
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    mounted.push({ root, host })
    act(() => root.render(createElement(Lists, { projects: false })))
    act(() => root.render(createElement(Lists, { projects: true })))
    expect(host.querySelector('[data-name="projects"]')).not.toBeNull()
    expect(started).toHaveLength(0)
  })

  it("closes the keeper's current child when it was swapped while the list opened (desktop#864)", () => {
    function Lists({ shown, projects }: { shown: boolean; projects: boolean }) {
      const motion = usePanelPresence(shown, 'start')
      return createElement(
        'div',
        { ref: motion.holder, hidden: !motion.present },
        createElement('section', { key: String(projects), 'data-name': projects ? 'projects' : 'list' })
      )
    }
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    mounted.push({ root, host })
    const render = (shown: boolean, projects: boolean) => act(() => root.render(createElement(Lists, { shown, projects })))
    render(false, false)
    render(true, false)
    expect(started).toHaveLength(1)
    // ChatList to ProjectsPane while the list slides open, then closed.
    render(true, true)
    render(false, true)
    expect(started[0].cancelled).toBe(true)
    expect(started.at(-1)!.effect.target).toBe(host.querySelector('[data-name="projects"]'))
    expect(started.at(-1)!.options.direction).toBe('reverse')
  })

  it('slides the divider beside the list with it, so the chat moves by both (desktop#860)', () => {
    widths = { list: 332, divider: 12 }
    function WithDivider({ shown }: { shown: boolean }) {
      const motion = usePanelPresence(shown, 'start', { withNext: true })
      return createElement(
        'div',
        null,
        createElement('div', { ref: motion.holder, hidden: !motion.present }, createElement('section', { 'data-name': 'list' })),
        motion.present ? createElement('div', { 'data-name': 'divider' }) : null
      )
    }
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    mounted.push({ root, host })
    const render = (shown: boolean) => act(() => root.render(createElement(WithDivider, { shown })))
    render(false)
    render(true)
    expect(host.querySelector('[data-name="divider"]')).not.toBeNull()
    expect(started[0].keyframes).toEqual(panelKeyframes('start', { width: 344, marginLeft: 0, marginRight: 0 }))
    act(() => finish(started[0]))
    render(false)
    // Kept while the list slides out, and gone with it.
    expect(host.querySelector('[data-name="divider"]')).not.toBeNull()
    expect(started[1].keyframes).toEqual(panelKeyframes('start', { width: 344, marginLeft: 0, marginRight: 0 }))
    act(() => finish(started[1]))
    expect(host.querySelector('[data-name="divider"]')).toBeNull()
  })

  it("drops a finished close's closed pose before the list slides back in", () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    mounted.push({ root, host })
    const render = (shown: boolean) => act(() => root.render(createElement(Keeper, { shown })))
    render(true)
    render(false)
    act(() => finish(started[0]))
    expect(host.querySelector('div')!.hidden).toBe(true)
    expect(started[0].options.fill).toBe('forwards')
    render(true)
    expect(started[0].cancelled).toBe(true)
    expect(started[1].options.direction).toBe('normal')
    expect(host.querySelector('div')!.hidden).toBe(false)
  })
})
