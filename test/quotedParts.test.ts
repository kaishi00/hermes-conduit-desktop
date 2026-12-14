import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { quotedMessage } from '../src/renderer/src/state/quote'
import { emptyTranscript, type TranscriptState } from '../src/renderer/src/state/transcript'

// Issue 1672: a message sent with several quotes draws a numbered card for each, its comment under it, then its words.
it("draws a sent message's quotes as numbered cards with their comments", async () => {
  const store = new Map<string, string>()
  vi.stubGlobal('window', { conduit: { platform: 'linux', onEvent: () => () => {} }, addEventListener() {}, removeEventListener() {} })
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) })
  try {
    const path = '../src/renderer/src/components/Transcript.tsx'
    const { Transcript } = await import(/* @vite-ignore */ path)
    const text = quotedMessage(
      [
        { author: 'Furina', text: 'First passage', comment: 'Why this?' },
        { author: 'Furina', text: 'Second passage' }
      ],
      'My own words'
    )
    const state = { ...emptyTranscript, items: [{ kind: 'user', key: 'u1', text }] } as unknown as TranscriptState
    const markup = renderToStaticMarkup(createElement(Transcript, { state, loading: false, error: null, author: 'Furina' }))
    expect(markup.match(/class="quoted-part"/g)).toHaveLength(2)
    expect(markup).toContain('First passage')
    expect(markup).toContain('Why this?')
    expect(markup).toContain('My own words')
    expect(markup).not.toContain('[Replying to parts')
  } finally {
    vi.unstubAllGlobals()
  }
})
