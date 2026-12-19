/** Shared bots as starter faces: a colored circle with the first letter (the plugin sends no pictures in stage 2). */
import type { GuestBotRow } from '@shared/guestTypes'

const HUES = [212, 152, 28, 280, 340, 188, 48, 100]

export function GuestBotFace({ bot, index, size = 40 }: { bot: GuestBotRow; index: number; size?: number }) {
  const letter = [...bot.name.trim()][0]?.toUpperCase() ?? '?'
  return (
    <span className="guest-face" aria-hidden style={{ width: size, height: size, fontSize: size * 0.45, background: `hsl(${HUES[index % HUES.length]} 55% 45%)` }}>
      {letter}
    </span>
  )
}

export function GuestBotFaces({ bots, selected, onPick }: { bots: readonly GuestBotRow[]; selected?: string; onPick?: (bot: GuestBotRow) => void }) {
  return (
    <div className="guest-faces">
      {bots.map((bot, index) =>
        onPick ? (
          <button key={bot.id} type="button" className={`guest-face-button${selected === bot.id ? ' selected' : ''}`} aria-pressed={selected === bot.id}
            onClick={() => onPick(bot)}>
            <GuestBotFace bot={bot} index={index} />
            <span>{bot.name}</span>
          </button>
        ) : (
          <span key={bot.id} className="guest-face-button">
            <GuestBotFace bot={bot} index={index} size={48} />
            <span>{bot.name}</span>
          </span>
        )
      )}
    </div>
  )
}
