/**
 * What a tab's page is fetching, so an answer about a page that has just loaded can wait until it has what
 * it shows (sharedBrowserHands.ts `settled`). A page has "loaded" when its own document is in; an app's page
 * then fetches its content, and a look in between is its empty shell (Eric's bot, 2026-11-30: a reload
 * answered with no posts, and a read a second later had the timeline).
 *
 * Only what can change the page counts: its documents, scripts, styles and fetches. A picture, a font, a
 * video or a beacon doesn't add anything the bot reads, and a socket never ends. A request out for longer
 * than `LONG_MS` is taken for one that is meant to stay open (a long poll, a stream).
 */

/** The kinds of request whose answer can change what a page shows. */
const COUNTED = new Set(['mainFrame', 'subFrame', 'stylesheet', 'script', 'xhr', 'other'])
/** A request out longer than this is one that stays open, not one the page is waiting on. */
export const LONG_MS = 4_000
/** The most requests remembered for one page: a page that never ends them doesn't grow this for ever. */
const MOST = 500

export class Traffic {
  /** By request id: the page that made it and when. */
  private readonly out = new Map<number, { contents: number; at: number }>()

  /** A request went out from a page. */
  began(id: number, contents: number | undefined, kind: string, now = Date.now()): void {
    if (typeof contents !== 'number' || !COUNTED.has(kind)) return
    if (this.out.size >= MOST) for (const [old, request] of this.out) if (now - request.at >= LONG_MS) this.out.delete(old)
    if (this.out.size >= MOST) return
    this.out.set(id, { contents, at: now })
  }

  /** A request ended: answered, failed or called off. */
  ended(id: number): void {
    this.out.delete(id)
  }

  /** How many requests a page has out that it may be waiting on. */
  busy(contents: number, now = Date.now()): number {
    let count = 0
    for (const request of this.out.values()) if (request.contents === contents && now - request.at < LONG_MS) count++
    return count
  }

  /** A page closed: its requests are no one's. */
  forget(contents: number): void {
    for (const [id, request] of this.out) if (request.contents === contents) this.out.delete(id)
  }
}
