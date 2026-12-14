// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { emptyTranscript, type TranscriptItem, type TranscriptState } from '../src/renderer/src/state/transcript'

// Issue 1757: a review's changes were listed under its summary, but nothing on the row said so. The
// card hides the browser's own marker (`.review-card > summary::-webkit-details-marker`), so the row
// read as a plain line and a user saw only "Memory updated". The phone's ReviewSummaryCard draws a
// chevron beside the summary while it has details, and so does the desktop's own folded run.

const transcriptPath = '../src/renderer/src/components/Transcript.tsx'
let Transcript: Parameters<typeof createElement>[0]

beforeEach(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  ;(window as unknown as { conduit: unknown }).conduit = new Proxy({ platform: 'linux' } as Record<string, unknown>, {
    get: (target, key: string) => (key in target ? target[key] : () => () => {})
  })
  Element.prototype.scrollIntoView ??= () => {}
  Transcript ??= ((await import(/* @vite-ignore */ transcriptPath)) as { Transcript: typeof Transcript }).Transcript
})

let root: Root | null = null
let container: HTMLDivElement
afterEach(() => {
  act(() => root?.unmount())
  root = null
  container?.remove()
})

function show(items: TranscriptItem[]) {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  act(() =>
    root!.render(
      createElement(Transcript as never, {
        state: { ...emptyTranscript, items } as TranscriptState,
        loading: false,
        error: null,
        chatId: 'chat-a'
      })
    )
  )
  return container.querySelector('.review-card') as HTMLDetailsElement
}

describe('a self-improvement review that lists its changes', () => {
  it('says on its row that there is a list to open, and keeps the list itself folded', () => {
    const card = show([
      { kind: 'review', key: 'rv-1', summary: 'Memory updated', details: ['Memory ➕ likes tea', 'Skill ✏️ deploy'], at: 0 }
    ])
    expect(card).toBeTruthy()
    // Folded, as on the phone (ReviewSummaryCard's `expanded = false`), so the chevron is the only sign.
    expect(card.open).toBe(false)
    const chevron = card.querySelector('summary .review-chevron')
    expect(chevron).toBeTruthy()
    // Inside the click's own target: the whole summary opens the card, the chevron included.
    expect(chevron!.closest('summary')).toBe(card.querySelector('summary'))
    // And it is not one of the changes.
    expect(card.querySelector('ul .review-chevron')).toBeNull()
  })

  it('turns the chevron once the card is open', () => {
    const card = show([{ kind: 'review', key: 'rv-1', summary: 'Memory updated', details: ['Memory ➕ likes tea'], at: 0 }])
    expect(card.querySelector('.review-chevron')).toBeTruthy()
    act(() => {
      card.open = true
    })
    // The turn is the stylesheet's (happy-dom lays nothing out): the rule names the open card.
    const css = readFileSync(join(__dirname, '../src/renderer/src/styles/app.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    expect(css).toMatch(/\.review-card\[open\][^{]*> summary \.review-chevron[^{]*\{[^}]*rotate\(90deg\)/)
  })

  it('leaves a review with no changes without a chevron to open nothing', () => {
    const card = show([{ kind: 'review', key: 'rv-2', summary: 'nothing new', details: [], at: 0 }])
    expect(card).toBeTruthy()
    expect(card.querySelector('summary .review-chevron')).toBeNull()
  })
})
