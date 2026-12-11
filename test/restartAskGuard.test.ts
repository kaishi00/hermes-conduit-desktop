import { beforeEach, describe, expect, it } from 'vitest'
import { RESTART_ASK_MS, claimRestartAsk, releaseRestartAsk, releaseRestartAsks, releaseRestartAsksOnNavigation } from '../src/main/restartAsk'

const A = 'https://a.example'
const B = 'https://b.example'
const WINDOW = 7
const OTHER_WINDOW = 8
const THIRD_WINDOW = 9

describe('the one gateway-restart question at a time (desktop#1588)', () => {
  beforeEach(() => {
    // Every holder a case claims with, so one case's claim never reaches the next.
    releaseRestartAsks(WINDOW)
    releaseRestartAsks(OTHER_WINDOW)
    releaseRestartAsks(THIRD_WINDOW)
  })

  it('lets the first window ask and turns the second one away while that question is up', () => {
    expect(claimRestartAsk(WINDOW, A, 1000)).toBe(true)
    expect(claimRestartAsk(OTHER_WINDOW, A, 1000)).toBe(false)
    // Another host is another question.
    expect(claimRestartAsk(OTHER_WINDOW, B, 1000)).toBe(true)
  })

  it('frees the host once the question is answered, and for the next window', () => {
    expect(claimRestartAsk(WINDOW, A, 1000)).toBe(true)
    releaseRestartAsk(WINDOW, A)
    expect(claimRestartAsk(OTHER_WINDOW, A, 2000)).toBe(true)
  })

  it('keeps the newer window’s question when the window whose claim expired answers late', () => {
    expect(claimRestartAsk(WINDOW, A, 1000)).toBe(true)
    // Window A's question stays up past the expiry; window B takes the host over.
    expect(claimRestartAsk(OTHER_WINDOW, A, 1000 + RESTART_ASK_MS)).toBe(true)
    // A answers its stale question, even with Cancel: B's live claim is B's, and a third window still finds it up.
    releaseRestartAsk(WINDOW, A)
    expect(claimRestartAsk(THIRD_WINDOW, A, 1000 + RESTART_ASK_MS + 1)).toBe(false)
    releaseRestartAsk(OTHER_WINDOW, A)
    expect(claimRestartAsk(THIRD_WINDOW, A, 1000 + RESTART_ASK_MS + 2)).toBe(true)
  })

  it('frees the questions a window was showing when that window goes, and only its own', () => {
    claimRestartAsk(WINDOW, A, 1000)
    claimRestartAsk(OTHER_WINDOW, B, 1000)
    releaseRestartAsks(WINDOW)
    expect(claimRestartAsk(OTHER_WINDOW, A, 1000)).toBe(true)
    // The other window's question still stands.
    expect(claimRestartAsk(WINDOW, B, 1000)).toBe(false)
  })

  it('lets a reloaded page ask again, since its question died with the page', () => {
    expect(claimRestartAsk(WINDOW, A, 1000)).toBe(true)
    // The window starts a navigation (a reload, or another page of the same app).
    releaseRestartAsks(WINDOW)
    expect(claimRestartAsk(WINDOW, A, 1001)).toBe(true)
  })

  it('frees the host when a navigation replaces the page, which takes its dialog with it', () => {
    expect(claimRestartAsk(WINDOW, A, 1000)).toBe(true)
    releaseRestartAsksOnNavigation(WINDOW, { isMainFrame: true, isSameDocument: false })
    // Another window can put its question up while the reloaded page asks again.
    expect(claimRestartAsk(OTHER_WINDOW, A, 1001)).toBe(true)
  })

  it('keeps the question when the page only changes within itself, since its dialog stays up', () => {
    expect(claimRestartAsk(WINDOW, A, 1000)).toBe(true)
    // A docked chat pointed at another chat: the frame's src changes hash-only, and the dialog stays on screen.
    releaseRestartAsksOnNavigation(WINDOW, { isMainFrame: true, isSameDocument: true })
    expect(claimRestartAsk(OTHER_WINDOW, A, 1001)).toBe(false)
  })

  it('keeps the question when another frame of the window navigates', () => {
    expect(claimRestartAsk(WINDOW, A, 1000)).toBe(true)
    releaseRestartAsksOnNavigation(WINDOW, { isMainFrame: false, isSameDocument: false })
    expect(claimRestartAsk(OTHER_WINDOW, A, 1001)).toBe(false)
  })

  it('expires a question left open far too long, so a reloaded window cannot hold the host', () => {
    expect(claimRestartAsk(WINDOW, A, 1000)).toBe(true)
    expect(claimRestartAsk(OTHER_WINDOW, A, 1000 + RESTART_ASK_MS - 1)).toBe(false)
    expect(claimRestartAsk(OTHER_WINDOW, A, 1000 + RESTART_ASK_MS)).toBe(true)
  })

  it('refuses a claim with no host named', () => {
    expect(claimRestartAsk(WINDOW, '')).toBe(false)
  })
})
