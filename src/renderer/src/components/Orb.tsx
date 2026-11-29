import { useEffect, useRef } from 'react'
import { MODE_FRAMES, paintFrame, resolvePreset, type OrbSize, type OrbState, type OrbTint } from '../vendor/thinking-orbs/engine.js'

export type { OrbState } from '../vendor/thinking-orbs/engine.js'

/**
 * What a bot is doing, as a small dotted orb (thinking-orbs, vendored in
 * vendor/thinking-orbs): its shape names the activity, in the working blue,
 * since gold is for buttons. The app waiting on a click is a Spinner instead
 * (docs/design/animation-libraries.md in hermes-conduit, Eric 2026-11-29).
 *
 * Always beside words that say the same, so it's hidden from screen readers.
 * Under Reduce Motion it draws one still frame. Every orb on screen shares
 * one animation frame, and one scrolled away or in a hidden window stops.
 */
export function Orb({ state, size = 20, className }: { state: OrbState; size?: OrbSize; className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const element = canvas.current
    const context = element?.getContext('2d')
    if (!element || !context) return
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    element.width = Math.round(size * dpr)
    element.height = Math.round(size * dpr)
    const { mode, speed, opts } = resolvePreset(state, size)
    const frame = MODE_FRAMES[mode]
    let look = lookOf(element)
    const draw = (seconds: number) => {
      context.setTransform(dpr, 0, 0, dpr, 0, 0)
      context.clearRect(0, 0, size, size)
      paintFrame(context, frame(size, seconds * speed, opts), look.dark, look.tint)
    }
    const still = () => draw(STILL_AT)
    const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    const scheme = window.matchMedia?.('(prefers-color-scheme: dark)')
    let visible = true
    const sync = () => {
      look = lookOf(element)
      if (motion?.matches || !visible) {
        clock.delete(draw)
        still()
      } else clock.add(draw)
      tick()
    }
    const io =
      typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver(([entry]) => {
            visible = !!entry?.isIntersecting
            sync()
          })
    io?.observe(element)
    motion?.addEventListener?.('change', sync)
    scheme?.addEventListener?.('change', sync)
    sync()
    return () => {
      clock.delete(draw)
      io?.disconnect()
      motion?.removeEventListener?.('change', sync)
      scheme?.removeEventListener?.('change', sync)
    }
  }, [state, size])
  return (
    <canvas
      ref={canvas}
      className={className ? `orb ${className}` : 'orb'}
      data-state={state}
      style={{ width: size, height: size }}
      aria-hidden="true"
    />
  )
}

/** The frame a still orb shows: one that reads as its state. */
const STILL_AT = 0.6

/** The orbs drawing now, all on one animation frame. */
const clock = new Set<(seconds: number) => void>()
let frameId = 0

function tick() {
  if (frameId || !clock.size || typeof requestAnimationFrame === 'undefined') return
  frameId = requestAnimationFrame(now => {
    frameId = 0
    // A hidden window draws nothing; the first frame back picks up in phase.
    if (document.visibilityState !== 'hidden') for (const draw of clock) draw(now / 1000)
    tick()
  })
}

/** Light dots on the dark look, dark ones on the light, tinted the working blue. */
function lookOf(element: Element): { dark: boolean; tint?: OrbTint } {
  const style = getComputedStyle(element)
  return { dark: style.colorScheme !== 'light', tint: hexTint(style.getPropertyValue('--working')) }
}

export function hexTint(value: string): OrbTint | undefined {
  const hex = value.trim().match(/^#([0-9a-f]{6})$/i)?.[1]
  if (!hex) return undefined
  return { r: parseInt(hex.slice(0, 2), 16), g: parseInt(hex.slice(2, 4), 16), b: parseInt(hex.slice(4, 6), 16) }
}
