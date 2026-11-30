import { useEffect, useRef, type RefObject } from 'react'
import { ANIMATE_CALL_EVENT, animatesCall, barLevel, glowBreath, levelMotion, levelMoves, levelPhase, levelTint, type CallBarPhase } from '../state/callLevel'

/** Twelve bars: the call bar sits between the phone's minimised bar (five) and its call screen (thirty). */
export const CALL_BARS = 12

/**
 * A call's level bars, the phone's V2 call screen (state/callLevel.ts).
 * While the call listens they rise with your microphone (`level`, 0...1,
 * written each frame by whoever meters it), so you can see it hears you.
 *
 * They hold still under Reduce Motion or with "Animate the call orb" off,
 * and move at 20 frames a second, as the phone's do, straight on the page
 * rather than through React. Beside words that say the same, so they're
 * hidden from screen readers.
 */
export function CallLevelBars({ phase, muted = false, level }: { phase: CallBarPhase; muted?: boolean; level?: RefObject<number> }) {
  const shown = levelPhase(phase, muted)
  const box = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    const element = box.current
    if (!element) return
    const bars = Array.from(element.querySelectorAll<HTMLElement>('.voice-call-bar'))
    const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    let frame = 0
    let last = 0
    const paint = (seconds: number, moves: boolean) => {
      const input = level ? level.current : undefined
      bars.forEach((bar, index) => {
        bar.style.transform = `scaleY(${barLevel(index, bars.length, seconds, shown, moves, input).toFixed(3)})`
      })
      element.style.setProperty('--breath', glowBreath(seconds, moves).toFixed(3))
    }
    const tick = (ms: number) => {
      frame = requestAnimationFrame(tick)
      if (ms - last < 1000 / 20 - 4) return
      last = ms
      paint(ms / 1000, true)
    }
    const sync = () => {
      cancelAnimationFrame(frame)
      if (levelMoves(shown, !motion?.matches && animatesCall())) frame = requestAnimationFrame(tick)
      else paint(0, false)
    }
    sync()
    motion?.addEventListener?.('change', sync)
    window.addEventListener(ANIMATE_CALL_EVENT, sync)
    return () => {
      cancelAnimationFrame(frame)
      motion?.removeEventListener?.('change', sync)
      window.removeEventListener(ANIMATE_CALL_EVENT, sync)
    }
  }, [shown, level])

  const still = (index: number) => barLevel(index, CALL_BARS, 0, shown, false)
  return (
    <span
      ref={box}
      className={`voice-call-bars level-${shown}`}
      style={{ ['--tint' as string]: levelTint(shown), opacity: levelMotion(shown).opacity }}
      aria-hidden="true"
    >
      {Array.from({ length: CALL_BARS }, (_, index) => (
        <span key={index} className="voice-call-bar" style={{ transform: `scaleY(${still(index).toFixed(3)})` }} />
      ))}
    </span>
  )
}
