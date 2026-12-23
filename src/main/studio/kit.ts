/**
 * The Studio hook a scene page calls, written into the agent's project by
 * studio_kit. Plain TypeScript with no imports, so it fits any page: GSAP,
 * Motion Canvas, CSS animations, a canvas loop. The scene hands over how to
 * seek and how long it is; the Stage (an iframe in Studio's window) drives it
 * with postMessage, and Studio's renderer drives it through window.__studio.
 */
export const KIT_FILE = 'studio-kit.ts'

export const KIT_SOURCE = `// Conduit Studio scene hook. Written by Conduit (studio_kit); safe to commit.
// Call once the scene's timeline exists:
//   attachStudio({ dur: 12, seek: t => { tl.pause().time(t, false) }, tl, w: 1920, h: 1080 })
// dur: seconds. seek(t) must draw the frame at t seconds exactly, every time (no wall clock); return
// nothing, or a Promise when drawing is async. tl: a GSAP timeline, optional. w, h: the frame's
// size in pixels (default 1920×1080); the Stage and the renders use it.
// Things the person can point at: elements the GSAP timeline animates that have an id or a
// data-studio="name" attribute, or with no timeline, every [data-studio] element.
type StudioOpts = { dur: number; seek: (t: number) => unknown; tl?: any; w?: number; h?: number }

export function attachStudio(o: StudioOpts) {
  const w = window as any
  const inStage = parent !== window
  const tell = (type: string, d: Record<string, unknown> = {}) => { if (inStage) parent.postMessage({ studio: type, ...d }, '*') }
  const frames = () => new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r())))
  let t = 0, generation = 0
  // A draw already in flight can still move the elements, even across a hook replacement.
  // Wait for it, then let only the newest request draw. No need to queue the paint ticks.
  let drawing: Promise<void> | undefined = w.__studioOff?.()
  const show = async (x: number, turn: number) => {
    if (drawing) await drawing
    if (turn !== generation) return
    // Only wait for a real Promise: a GSAP timeline is thenable and settles when it completes.
    const r = o.seek(x)
    if (r instanceof Promise) {
      drawing = r.then(() => {}, () => {})
      await r
    }
  }
  const settle = async (x: number, turn: number) => {
    t = Math.max(0, Math.min(o.dur, x))
    await show(t, turn)
    if (turn === generation) await frames()
  }
  const seek = async (x: number) => {
    const turn = ++generation
    await settle(x, turn)
    if (turn !== generation) throw new Error('Studio seek superseded')
    return t
  }
  const failed = (turn: number, error: unknown) => {
    if (turn === generation) tell('error', { message: String(error) })
  }
  const play = (turn: number) => {
    if (t >= o.dur) t = 0
    const start = t
    const clock = performance.now()
    const loop = async () => {
      if (turn !== generation) return
      const x = start + (performance.now() - clock) / 1000
      try {
        if (x >= o.dur) {
          await settle(o.dur, turn)
          if (turn === generation) tell('time', { t, playing: false, ended: true })
          return
        }
        t = x
        await show(t, turn)
        if (turn !== generation) return
        tell('time', { t, playing: true })
        requestAnimationFrame(loop)
      } catch (error) { failed(turn, error) }
    }
    requestAnimationFrame(loop)
  }
  const objects = () => {
    const m = new Map<Element, { sel: string; moves: number[][] }>()
    const key = (el: Element) => el.id ? '#' + el.id : '[data-studio="' + el.getAttribute('data-studio') + '"]'
    if (o.tl && o.tl.getChildren) {
      for (const tw of o.tl.getChildren(true, true, false)) for (const el of tw.targets())
        if (el instanceof Element && (el.id || el.getAttribute('data-studio'))) {
          const k = m.get(el) || { sel: key(el), moves: [] }
          k.moves.push([+tw.startTime().toFixed(2), +(tw.startTime() + tw.duration()).toFixed(2)])
          m.set(el, k)
        }
    } else for (const el of document.querySelectorAll('[data-studio]')) m.set(el, { sel: key(el), moves: [] })
    return [...m.entries()].map(([el, k]) => { const b = el.getBoundingClientRect(); return { ...k, shown: shown(el, b), box: [b.x, b.y, b.width, b.height].map(Math.round) } })
      .filter(k => k.box[2] > 2 && k.box[3] > 2 && k.shown)
  }
  const onMessage = async (e: MessageEvent) => {
    const m = e.data || {}
    if (m.studioCmd === 'play') return play(++generation)
    if (m.studioCmd === 'pause') { generation++; tell('time', { t, playing: false }); return }
    if (m.studioCmd !== 'seek' && m.studioCmd !== 'objects') return
    const turn = ++generation
    try {
      await settle(m.t ?? t, turn)
      if (turn !== generation) return
      if (m.studioCmd === 'objects') tell('objects', { list: objects(), t, id: m.id })
      else tell('time', { t, playing: false, id: m.id })
    } catch (error) { failed(turn, error) }
  }
  const onError = (e: ErrorEvent) => tell('error', { message: String(e.message) })
  addEventListener('message', onMessage)
  addEventListener('error', onError)
  w.__studioOff = () => {
    generation++
    removeEventListener('message', onMessage)
    removeEventListener('error', onError)
    return drawing
  }
  w.__studio = { dur: o.dur, w: o.w || 1920, h: o.h || 1080, seek, time: () => t }
  tell('ready', { dur: o.dur, w: o.w || 1920, h: o.h || 1080 })
}

// Only what the person can see at this moment: on screen and not faded out.
function shown(el: Element, b: DOMRect) {
  if (b.right < 0 || b.bottom < 0 || b.left > innerWidth || b.top > innerHeight) return false
  let a = 1
  for (let e: Element | null = el; e; e = e.parentElement) {
    const cs = getComputedStyle(e)
    if (cs.visibility === 'hidden' || cs.display === 'none') return false
    a *= parseFloat(cs.opacity || '1')
  }
  return a > 0.08
}
`
