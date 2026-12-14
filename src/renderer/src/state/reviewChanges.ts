/**
 * What a self-improvement review changed (desktop issue 1757): the memory, user profile and skill writes each review
 * of a chat applied, with the file each one landed in, as the Conduit plugin keeps them (`GET /review-changes`,
 * plugin review_changes.py). A review's card lists them when opened, and each one with a file opens it.
 */
import { t } from '../../../shared/i18n'
import { scoped } from './capabilities'

export const REVIEW_CHANGES_PATH = '/api/plugins/conduit_push/review-changes'

export type ReviewArea = 'memory' | 'user' | 'skill'
export type ReviewAction = 'added' | 'changed' | 'removed'

export interface ReviewChange {
  area: ReviewArea
  action: ReviewAction
  /** The skill's name. */
  name?: string
  /** The skill's file, when not its SKILL.md. */
  file?: string
  /** What the entry or text reads now (what went, for a removal). */
  text?: string
  /** What it read before a change. */
  before?: string
  /** The file on the host the change landed in, when there still is one. */
  path?: string
  /** The skill's folder. */
  folder?: string
}

export interface KeptReview {
  id: string
  /** Seconds, on the host's clock. */
  at: number
  /** Hermes' summary as the review's line shows it, after its "💾 Self-improvement review:". */
  summary: string
  changes: ReviewChange[]
}

const AREAS: readonly string[] = ['memory', 'user', 'skill']
const ACTIONS: readonly string[] = ['added', 'changed', 'removed']
const str = (value: unknown) => (typeof value === 'string' && value ? value : undefined)

export function reviewChangesPath(sessionIds: readonly string[], profile: string): string {
  const ids = [...new Set(sessionIds.filter(Boolean))]
  if (!ids.length) return scoped(REVIEW_CHANGES_PATH, profile)
  return scoped(`${REVIEW_CHANGES_PATH}?${ids.map(id => `session_id=${encodeURIComponent(id)}`).join('&')}`, profile)
}

export function parseReviewChanges(raw: unknown): KeptReview[] {
  const reviews = (raw as { reviews?: unknown } | null)?.reviews
  if (!Array.isArray(reviews)) return []
  return reviews.flatMap(review => {
    const r = review as Record<string, unknown>
    if (typeof r?.at !== 'number' || !Array.isArray(r.changes)) return []
    const changes = r.changes.flatMap((c: Record<string, unknown>) => {
      if (!c || !AREAS.includes(c.area as string) || !ACTIONS.includes(c.action as string)) return []
      const change: ReviewChange = { area: c.area as ReviewArea, action: c.action as ReviewAction }
      for (const key of ['name', 'file', 'text', 'before', 'path', 'folder'] as const) {
        const value = str(c[key])
        if (value) change[key] = value
      }
      return change.area === 'skill' && !change.name ? [] : [change]
    })
    return changes.length ? [{ id: str(r.id) ?? '', at: r.at, summary: str(r.summary) ?? '', changes }] : []
  })
}

const squash = (text: string) => text.replace(/\s+/g, ' ').trim()

/**
 * The kept review a card shows: one whose summary the card's text holds (Hermes may have put its words in another
 * language around it), nearest the card's time and within ten minutes of it; else the nearest within two minutes.
 * A card with no time (one read back from the chat) takes the newest that matches.
 */
export function matchReview(reviews: readonly KeptReview[], body: string | undefined, at: number | undefined): KeptReview | null {
  const text = squash(body ?? '')
  const distance = (review: KeptReview) => (at === undefined ? 0 : Math.abs(review.at * 1000 - at))
  const nearest = (list: readonly KeptReview[]) => list.reduce<KeptReview | null>((best, r) => (!best || distance(r) < distance(best) || (distance(r) === distance(best) && r.at > best.at) ? r : best), null)
  const said = reviews.filter(r => r.summary && text.includes(squash(r.summary)))
  if (at === undefined) return nearest(said)
  // "Memory updated" repeats: a card whose own review is gone takes no other one ten minutes away.
  const sameWords = nearest(said)
  if (sameWords && distance(sameWords) <= 600_000) return sameWords
  const near = nearest(reviews)
  return near && distance(near) <= 120_000 ? near : null
}

/** The changes by what happened to them, in the order the card shows them. */
export function groupChanges(changes: readonly ReviewChange[]): { action: ReviewAction; label: string; changes: ReviewChange[] }[] {
  const labels: Record<ReviewAction, string> = { added: t('Added'), changed: t('Changed'), removed: t('Removed') }
  return (['added', 'changed', 'removed'] as const)
    .map(action => ({ action, label: labels[action], changes: changes.filter(c => c.action === action) }))
    .filter(group => group.changes.length)
}

/** Where a change landed, as the card names it. */
export function changePlace(change: ReviewChange): string {
  if (change.area === 'memory') return t('Memory')
  if (change.area === 'user') return t('User profile')
  return `${t('Skill')} ${change.name ?? ''}${change.file ? ` · ${change.file}` : ''}`
}

/** The folder a change's file opens in: the skill's own, else the file's. */
export function changeFolder(change: ReviewChange): string | null {
  if (!change.path) return null
  if (change.folder) return change.folder
  const cut = Math.max(change.path.lastIndexOf('/'), change.path.lastIndexOf('\\'))
  return cut > 0 ? change.path.slice(0, cut) : null
}
