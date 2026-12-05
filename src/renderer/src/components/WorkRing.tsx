import { useContext } from 'react'
import { GlowContext } from './GlowColors'

/**
 * A bot at work, drawn on its face (Eric, 2026-11-26): a thin arc circling it while it works, and a
 * steady amber ring with the count when something needs you, which pulses once as it appears. The
 * words stay in the row's tooltip and label; this is only the mark. Its parent is position: relative.
 * The arc is the bot's own glow color, the one its face's ring and its chat take, as the phone's comet
 * is (Eric, 2026-12-05); needs you stays amber whatever the bot's color.
 */
export function WorkRing({ needs, bot }: { needs: number; bot: string }) {
  const color = useContext(GlowContext)(bot)
  return (
    <span
      className={`work-ring ${needs > 0 ? 'needs' : 'working'}`}
      style={{ ['--work-color' as string]: color }}
      aria-hidden="true"
    >
      {needs > 0 ? <b className="work-ring-count">{needs}</b> : null}
    </span>
  )
}
