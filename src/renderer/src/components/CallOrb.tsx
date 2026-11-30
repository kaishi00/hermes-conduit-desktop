import { useEffect, useRef, useState, type RefObject } from 'react'
import { LIQUID_ORB_FRAGMENT, LIQUID_ORB_VERTEX } from '../vendor/liquid-orb/shader'
import {
  ANIMATE_CALL_ORB_EVENT,
  OrbTransition,
  animatesCallOrb,
  callOrbLook,
  frameUniforms,
  framesPerSecond,
  isSoftwareRenderer,
  louder,
  micAudio,
  speechAudio,
  speedOf,
  type CallOrbPhase,
  type LiquidOrbState
} from '../state/liquidOrb'
import { micScale } from '../state/call'

/**
 * A call's orb: the phone's liquid glass orb (state/liquidOrb.ts), drawn
 * with WebGL, blue while the call listens, gold while Hermes speaks, calm
 * otherwise. While it listens it swells with your microphone (`level`, 0...1,
 * written each frame by whoever meters it), so you can see it hears you.
 *
 * It holds one still frame under Reduce Motion or with "Animate the call
 * orb" off. Where WebGL can't draw it (no graphics acceleration, a software
 * renderer, a shader that won't compile, a lost context) and on a failed
 * call it is the plain dot, which still grows with your voice. Beside words
 * that say the same, so it's hidden from screen readers.
 */
export function CallOrb({ phase, muted = false, level }: { phase: CallOrbPhase; muted?: boolean; level?: RefObject<number> }) {
  const look = callOrbLook(phase, muted)
  const [glFailed, setGlFailed] = useState(false)
  // Until the shader's first frame (it builds in the background), the dot.
  const [drawn, setDrawn] = useState(false)
  const liquid = look !== null && !glFailed
  const box = useRef<HTMLSpanElement>(null)
  const dot = useRef<HTMLSpanElement>(null)
  // The renderer reads these each frame, so a phase change never rebuilds it.
  const target = useRef({ state: look?.state ?? 'idle', speech: look?.speech ?? 0 })
  target.current = { state: look?.state ?? target.current.state, speech: look?.speech ?? 0 }
  const poke = useRef<() => void>(() => undefined)
  useEffect(() => poke.current(), [look?.state, look?.speech])

  useEffect(() => {
    const holder = box.current
    if (!liquid || !holder) return
    // A canvas of its own for each run: a context closed on cleanup can't be
    // opened again on the same canvas, and StrictMode runs this twice.
    const element = document.createElement('canvas')
    holder.appendChild(element)
    const gl = openOrb(element)
    if (!gl) {
      element.remove()
      setGlFailed(true)
      return
    }
    const transition = new OrbTransition(target.current.state)
    const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    let animates = !motion?.matches && animatesCallOrb()
    let frame = 0
    let lastFrame = performance.now() / 1000
    let lastDrawn = 0
    let motionPhase = 0
    let speechLevel = 0
    let failed = false
    let shownOnce = false

    const fail = () => {
      if (failed) return
      failed = true
      cancelAnimationFrame(frame)
      setGlFailed(true)
    }
    const draw = (now: number) => {
      // Read each frame: the window may have moved to another display.
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      const width = Math.round(element.clientWidth * dpr)
      const height = Math.round(element.clientHeight * dpr)
      if (!width || !height) return
      if (element.width !== width || element.height !== height) {
        element.width = width
        element.height = height
      }
      const state: LiquidOrbState = target.current.state
      transition.update(state, now, animates)
      const shown = transition.sample(now)
      let audio = null
      if (animates) {
        const delta = Math.min(0.1, Math.max(0, now - lastFrame))
        // Eases speech in and out over about a quarter second.
        speechLevel += (target.current.speech - speechLevel) * Math.min(1, delta * 4)
        audio = louder(speechAudio(speechLevel, now), micAudio(state === 'listening' ? (level?.current ?? 0) : 0))
        motionPhase += delta * speedOf(shown, audio)
      }
      lastFrame = now
      if (!gl.draw(frameUniforms(shown, audio, width, height, motionPhase))) fail()
      else if (!shownOnce) {
        shownOnce = true
        setDrawn(true)
      }
    }
    const tick = (ms: number) => {
      frame = requestAnimationFrame(tick)
      if (!gl.ready()) return
      const now = ms / 1000
      // Frames only where they show: 60 while Hermes speaks, 30 otherwise.
      if (now - lastDrawn < 1 / framesPerSecond(target.current.state) - 0.004) return
      lastDrawn = now
      draw(now)
    }
    // A still orb draws once the shader is built, and again on each change.
    const still = () => {
      cancelAnimationFrame(frame)
      if (gl.ready()) draw(performance.now() / 1000)
      else frame = requestAnimationFrame(still)
    }
    const start = () => {
      cancelAnimationFrame(frame)
      if (failed) return
      lastFrame = performance.now() / 1000
      if (animates) frame = requestAnimationFrame(tick)
      else still()
    }
    const sync = () => {
      animates = !motion?.matches && animatesCallOrb()
      start()
    }
    poke.current = () => {
      if (!animates && !failed) still()
    }
    gl.onFail(fail)
    motion?.addEventListener?.('change', sync)
    window.addEventListener(ANIMATE_CALL_ORB_EVENT, sync)
    start()
    return () => {
      cancelAnimationFrame(frame)
      poke.current = () => undefined
      motion?.removeEventListener?.('change', sync)
      window.removeEventListener(ANIMATE_CALL_ORB_EVENT, sync)
      gl.close()
      element.remove()
    }
  }, [liquid, level])

  // The plain dot grows with your voice, as the call bar's orb always has.
  const metersDot = !liquid && level !== undefined && phase === 'listening' && !muted
  useEffect(() => {
    const element = dot.current
    if (!metersDot || !element) return
    let frame = 0
    const meter = () => {
      element.style.transform = `scale(${micScale(level?.current ?? 0)})`
      frame = requestAnimationFrame(meter)
    }
    frame = requestAnimationFrame(meter)
    return () => {
      cancelAnimationFrame(frame)
      element.style.transform = ''
    }
  }, [metersDot, level])

  if (!liquid) return <span ref={dot} className="voice-call-orb" aria-hidden="true" />
  return (
    <span ref={box} className={`voice-call-orb liquid${drawn ? '' : ' building'}`} style={{ opacity: look.opacity }} aria-hidden="true" />
  )
}

interface OrbGl {
  /** Whether the shader is built: it compiles in the background where the driver can. */
  ready(): boolean
  /** Draws one frame; false when the context or the shader failed. */
  draw(uniforms: Float32Array): boolean
  onFail(handler: () => void): void
  close(): void
}

/** The shader on a WebGL2 context, or null where there's no hardware WebGL2. */
function openOrb(canvas: HTMLCanvasElement): OrbGl | null {
  let gl: WebGL2RenderingContext | null = null
  try {
    gl = canvas.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'low-power',
      // A software renderer would spend the CPU on it: the dot is better.
      failIfMajorPerformanceCaveat: true
    })
  } catch {
    gl = null
  }
  if (!gl) return null
  const context = gl
  // Headless and some drivers hand out a software context anyway.
  const info = context.getExtension('WEBGL_debug_renderer_info')
  if (info && isSoftwareRenderer(String(context.getParameter(info.UNMASKED_RENDERER_WEBGL)))) {
    context.getExtension('WEBGL_lose_context')?.loseContext()
    return null
  }
  const parallel = context.getExtension('KHR_parallel_shader_compile')
  const shader = (type: number, source: string) => {
    const s = context.createShader(type)
    if (!s) return null
    context.shaderSource(s, source)
    context.compileShader(s)
    return s
  }
  const vertex = shader(context.VERTEX_SHADER, LIQUID_ORB_VERTEX)
  const fragment = shader(context.FRAGMENT_SHADER, LIQUID_ORB_FRAGMENT)
  const program = context.createProgram()
  if (!vertex || !fragment || !program) return null
  context.attachShader(program, vertex)
  context.attachShader(program, fragment)
  context.linkProgram(program)
  const buffer = context.createBuffer()
  const vao = context.createVertexArray()
  let state: 'building' | 'ready' | 'failed' = 'building'
  let failHandler: () => void = () => undefined
  const failNow = () => {
    if (state === 'failed') return
    state = 'failed'
    failHandler()
  }
  const finish = () => {
    if (!context.getProgramParameter(program, context.LINK_STATUS)) {
      console.warn('Call orb shader failed to build', context.getShaderInfoLog(fragment) || context.getProgramInfoLog(program))
      failNow()
      return
    }
    const block = context.getUniformBlockIndex(program, 'Uniforms_block_0Fragment')
    if (block === context.INVALID_INDEX || !buffer) {
      failNow()
      return
    }
    context.uniformBlockBinding(program, block, 0)
    context.bindBufferBase(context.UNIFORM_BUFFER, 0, buffer)
    context.useProgram(program)
    context.bindVertexArray(vao)
    context.disable(context.BLEND)
    state = 'ready'
  }
  const lost = (event: Event) => {
    event.preventDefault()
    failNow()
  }
  canvas.addEventListener('webglcontextlost', lost)
  return {
    ready() {
      if (state === 'building') {
        if (context.isContextLost()) failNow()
        else if (!parallel || context.getProgramParameter(program, parallel.COMPLETION_STATUS_KHR)) finish()
      }
      return state === 'ready'
    },
    draw(uniforms) {
      if (state !== 'ready' || context.isContextLost()) {
        failNow()
        return false
      }
      context.viewport(0, 0, canvas.width, canvas.height)
      context.bufferData(context.UNIFORM_BUFFER, uniforms, context.DYNAMIC_DRAW)
      context.clearColor(0, 0, 0, 0)
      context.clear(context.COLOR_BUFFER_BIT)
      context.drawArrays(context.TRIANGLES, 0, 3)
      return true
    },
    onFail(handler) {
      failHandler = handler
      if (state === 'failed') handler()
    },
    close() {
      canvas.removeEventListener('webglcontextlost', lost)
      failHandler = () => undefined
      if (context.isContextLost()) return
      context.deleteProgram(program)
      context.deleteShader(vertex)
      context.deleteShader(fragment)
      context.deleteBuffer(buffer)
      context.deleteVertexArray(vao)
      // Frees the context now rather than at garbage collection: a call bar
      // opened many times would otherwise run into the browser's limit.
      context.getExtension('WEBGL_lose_context')?.loseContext()
    }
  }
}
