/**
 * What a self-improvement review changed (desktop issue 1757), listed in its card when opened: what was added,
 * changed and removed in memory, the user profile and skills, each with Open for the file it landed in, which
 * opens in the Folder's editor rooted at its folder (the memory folder, or the skill's).
 */
import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { t } from '@shared/i18n'
import { gateway } from '../gateway'
import { cancelFrontDialog } from '../state/dialogs'
import { changeFolder, changePlace, groupChanges, matchReview, parseReviewChanges, reviewChangesPath, type ReviewChange } from '../state/reviewChanges'
import { FilesPanel } from './FilesPanel'
import { inSelectMenu } from './Select'

/** The chat a transcript shows, for its reviews' changes. */
export interface ReviewChat {
  profile: string
  /** Each id the chat goes by. */
  sessionIds: string[]
}

export const ReviewChatContext = createContext<ReviewChat | null>(null)

/** A review card's changes, read once the card (the `details` it is in) first opens. */
export function ReviewChangesWhenOpen({ body, at }: { body?: string; at?: number }) {
  const place = useRef<HTMLDivElement>(null)
  const [opened, setOpened] = useState(false)
  useEffect(() => {
    const card = place.current?.closest('details')
    if (!card) return
    const seen = () => card.open && setOpened(true)
    seen()
    card.addEventListener('toggle', seen)
    return () => card.removeEventListener('toggle', seen)
  }, [])
  return <div ref={place}>{opened ? <ReviewChanges body={body} at={at} /> : null}</div>
}

/** A review card's changes, read when the card opens. Nothing shows while there's nothing to list. */
export function ReviewChanges({ body, at }: { body?: string; at?: number }) {
  const chat = useContext(ReviewChatContext)
  const [changes, setChanges] = useState<ReviewChange[] | null>(null)
  const [opened, setOpened] = useState<ReviewChange | null>(null)
  const ids = chat?.sessionIds.filter(Boolean) ?? []
  const key = chat ? `${chat.profile}\n${ids.join('\n')}` : ''
  useEffect(() => {
    if (!chat || !ids.length) return
    let live = true
    // An older plugin, or a review from before this one kept them: the card keeps Hermes' line alone.
    void gateway
      .http('GET', reviewChangesPath(ids, chat.profile), undefined, 8_000)
      .then(raw => live && setChanges(matchReview(parseReviewChanges(raw), body, at)?.changes ?? null))
      .catch(() => undefined)
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, body, at])
  if (!changes?.length || !chat) return null
  return (
    <div className="review-changes">
      {groupChanges(changes).map(group => (
        <section key={group.action} className={`review-group ${group.action}`}>
          <span className="review-group-label">{group.label}</span>
          {group.changes.map((change, index) => (
            <div key={index} className="review-change">
              <div className="review-change-text">
                <span className="review-change-place">{changePlace(change)}</span>
                {change.text ? <span className="review-change-body">{change.text}</span> : null}
                {change.before ? <span className="review-change-before">{t('Was: {text}', { text: change.before })}</span> : null}
              </div>
              {change.path && changeFolder(change) ? (
                <button className="secondary small" onClick={() => setOpened(change)}>
                  {t('Open')}
                </button>
              ) : null}
            </div>
          ))}
        </section>
      ))}
      {opened ? <ReviewFileSheet change={opened} profile={chat.profile} onClose={() => setOpened(null)} /> : null}
    </div>
  )
}

/**
 * The review-file sheet's Esc: it answers the Folder's own prompt first (New File, Rename, Discard unsaved
 * changes?), never the sheet under it; else, outside the editor, it closes the sheet.
 */
export function reviewSheetKey(event: KeyboardEvent, close: () => void): void {
  if (event.key !== 'Escape' || event.defaultPrevented || inSelectMenu(event)) return
  if (cancelFrontDialog()) {
    event.preventDefault()
    event.stopImmediatePropagation()
    return
  }
  if (!(event.target as HTMLElement | null)?.closest?.('textarea')) {
    event.preventDefault()
    event.stopPropagation()
    close()
  }
}

/** A changed file in the Folder's editor, its folder as the root, over the chat. */
function ReviewFileSheet({ change, profile, onClose }: { change: ReviewChange; profile: string; onClose: () => void }) {
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => reviewSheetKey(event, () => close.current())
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])
  const [reveal] = useState(() => ({ path: change.path!, id: 1 }))
  return (
    // No close on a click outside: the editor may hold changes. Its own close button and Esc outside the editor close it.
    <div className="shortcuts-backdrop">
      <div className="shortcuts-sheet review-file-sheet" role="dialog" aria-modal="true" aria-label={changePlace(change)}>
        <FilesPanel
          root={changeFolder(change)!}
          profile={profile}
          refreshKey={0}
          reveal={reveal}
          onInsertPath={path => void navigator.clipboard.writeText(path).catch(() => undefined)}
          onClose={onClose}
        />
      </div>
    </div>
  )
}
