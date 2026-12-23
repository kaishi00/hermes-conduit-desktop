import { useContext, useEffect, useState } from 'react'
import { t } from '@shared/i18n'
import { drawnCard } from '../state/boards'
import { CardChatContext } from '../state/cardActions'
import { CODE_AFTER_MS, useReplyCard } from '../state/replyCards'
import { CardView } from './BoardView'
import { Markdown } from './Markdown'

/**
 * A card Hermes wrote in its reply (state/replyCards.ts), where the reply has it, growing while the reply streams:
 * what the user moved stays as they left it as more of the card arrives. A dashboard whose plugin doesn't compile
 * it, a chat with no dashboard of its own here (a room), and a block that draws nothing show the code.
 */
export function ReplyCardView({ markup, complete }: { markup: string; complete: boolean }) {
  const chat = useContext(CardChatContext)
  const shown = useReplyCard(chat?.written ? chat : null, markup, complete)
  const [late, setLate] = useState(false)
  // Still being written, or asked for: a moment's quiet before the code shows.
  const waiting = !!chat && chat.written !== false && shown === undefined
  useEffect(() => {
    if (!complete || !waiting) return
    const timer = window.setTimeout(() => setLate(true), CODE_AFTER_MS)
    return () => window.clearTimeout(timer)
  }, [complete, waiting])
  if (shown) {
    return (
      <div className="shown">
        {drawnCard(shown.card) ? (
          <CardView card={shown.card} titled growing />
        ) : (
          <div className="shown-card assistant">
            <Markdown text={shown.markdown} />
          </div>
        )}
      </div>
    )
  }
  if (waiting && !late) return <div className="meta">{t('Loading…')}</div>
  return <Markdown text={`~~~~ui\n${markup}\n~~~~`} />
}
