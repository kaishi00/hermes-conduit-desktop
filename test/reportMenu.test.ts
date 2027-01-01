// @vitest-environment happy-dom
import { act, createElement, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { leadingWith, parseReplyEnvelope, type QuoteRequest } from '../src/renderer/src/state/quote'
import { useQuoteDesk } from '../src/renderer/src/state/quoteDesk'
import type { TranscriptState } from '../src/renderer/src/state/transcript'
import { startsWorkstreams } from '../src/renderer/src/state/work'

// A scheduled job's report has a reply's ⋯ menu, and ⋯ starts a workstream (hermes-conduit issues 5601 and 5718):
// the real transcript and composer, as a chat holds them.
const LEAD = 'Start a workstream with this as context.'
const REPORT = Array.from({ length: 12 }, (_, i) => `Line ${i + 1} is **fine**.`).join('\n')
const ITEMS = [
  { kind: 'cron', key: 'c1', job: 'Price check', report: REPORT },
  { kind: 'assistant', key: 'r1', text: 'Two offers are worth a look.', streaming: false },
  { kind: 'assistant', key: 'n1', text: 'Still reading.', streaming: false, commentaryOf: 'r2' }
] as unknown as TranscriptState['items']

let host: HTMLDivElement
let root: Root
let chatSeq = 0
let sent: string[]

beforeEach(() => {
  ;(window as unknown as { conduit: unknown }).conduit = {
    platform: 'darwin',
    onEvent: () => () => {},
    preferences: { get: () => Promise.resolve({}), set: () => Promise.resolve() }
  }
  sent = []
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

async function draw(items: TranscriptState['items'], options: { startsWork?: boolean; quotes?: boolean } = {}) {
  const components = '../src/renderer/src/components/'
  const { Transcript } = await import(/* @vite-ignore */ `${components}Transcript.tsx`)
  const { Composer } = await import(/* @vite-ignore */ `${components}Composer.tsx`)
  const chatId = `report-menu-${++chatSeq}`
  function Chat({ startsWork }: { startsWork?: boolean }) {
    const [quote, setQuote] = useState<QuoteRequest | null>(null)
    const quoteDesk = useQuoteDesk()
    return createElement(
      'div',
      null,
      createElement(Transcript, {
        state: { items, running: false } as TranscriptState,
        loading: false,
        error: null,
        author: 'Atlas',
        chatId,
        onQuote: options.quotes === false ? undefined : setQuote,
        startsWork,
        quoteDesk
      }),
      createElement(Composer, { onSend: (text: string) => void sent.push(text), quote, quoteDesk, focusKey: chatId, draftKey: chatId })
    )
  }
  const render = (startsWork = options.startsWork) => act(() => root.render(createElement(Chat, { startsWork })))
  render()
  return render
}

const row = (key: string) => host.querySelector<HTMLElement>(`[data-key="${key}"]`)!
const more = (key: string) => row(key).querySelector<HTMLButtonElement>('button[aria-label="More"]')
const lines = (key: string) => Array.from(row(key).querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))
function open(key: string): string[] {
  act(() => more(key)!.click())
  return lines(key).map(line => line.textContent ?? '')
}
function pick(key: string, label: string) {
  if (!lines(key).length) open(key)
  act(() => lines(key).find(line => line.textContent === label)!.click())
}
const box = () => host.querySelector<HTMLTextAreaElement>('.composer-wrap textarea')!
function type(words: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
  act(() => {
    setter.call(box(), words)
    box().dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const send = () => act(() => void box().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })))

describe("a scheduled report's ⋯ menu", () => {
  it('quotes the whole report while it is folded, once', async () => {
    await draw(ITEMS)
    expect(row('c1').querySelector('[data-quote-source]')).toBeNull()
    expect(open('c1')).toEqual(['Quote'])
    pick('c1', 'Quote')
    expect(lines('c1')).toHaveLength(0)
    expect(host.querySelectorAll('.quote-chip')).toHaveLength(1)
    // As a reply's Quote: its comment opens to write in.
    expect(host.querySelector('.quote-editor-text')!.textContent).toBe(REPORT)
    // Quoted again, it is still one quote.
    pick('c1', 'Quote')
    expect(host.querySelectorAll('.quote-chip')).toHaveLength(1)
  })

  it('closes on Escape, and stays away from an empty report, one folded to a line, and a chat that quotes nothing', async () => {
    const items = [
      { kind: 'cron', key: 'c1', job: 'Price check', report: REPORT },
      { kind: 'cron', key: 'c2', job: 'Empty', report: '' },
      { kind: 'cron', key: 'c3', job: 'Acted on', report: REPORT, acted: true }
    ] as unknown as TranscriptState['items']
    await draw(items, { startsWork: true })
    open('c1')
    act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })))
    expect(lines('c1')).toHaveLength(0)
    expect(more('c2')).toBeNull()
    expect(more('c3')).toBeNull()
    act(() => row('c3').querySelector<HTMLButtonElement>('button[aria-expanded]')!.click())
    expect(open('c3')).toEqual(['Quote', 'Start a workstream'])
    act(() => root.unmount())
    root = createRoot(host)
    await draw(items, { startsWork: true, quotes: false })
    expect(more('c1')).toBeNull()
  })
})

describe('Start a workstream', () => {
  it('quotes the report and opens the message with what to do, and sends nothing by itself', async () => {
    await draw(ITEMS, { startsWork: true })
    pick('c1', 'Start a workstream')
    expect(sent).toEqual([])
    expect(host.querySelectorAll('.quote-chip')).toHaveLength(1)
    expect(host.querySelector('.quote-editor')).toBeNull()
    expect(box().value).toBe(`${LEAD} `)
    expect(document.activeElement).toBe(box())
    send()
    expect(sent).toHaveLength(1)
    expect(parseReplyEnvelope(sent[0]!)).toEqual({ quote: REPORT, message: LEAD })
  })

  it('keeps what was typed after its opening words, once', async () => {
    await draw(ITEMS, { startsWork: true })
    type('Find a cheaper one.')
    pick('r1', 'Start a workstream')
    pick('r1', 'Start a workstream')
    expect(box().value).toBe(`${LEAD}\n\nFind a cheaper one.`)
    expect(host.querySelectorAll('.quote-chip')).toHaveLength(1)
    send()
    expect(parseReplyEnvelope(sent[0]!)).toEqual({ quote: 'Two offers are worth a look.', message: `${LEAD}\n\nFind a cheaper one.` })
  })

  it('comes and goes with the bot’s workstreams, on rows already drawn, and never on a progress note', async () => {
    const render = await draw(ITEMS, { startsWork: false })
    expect(open('r1')).toEqual(['Quote'])
    render(true)
    expect(lines('r1').map(line => line.textContent)).toEqual(['Quote', 'Start a workstream'])
    expect(open('n1')).toEqual(['Quote'])
    expect(open('c1')).toEqual(['Quote', 'Start a workstream'])
    render(false)
    expect(lines('c1').map(line => line.textContent)).toEqual(['Quote'])
  })

  it('is offered once the bot’s work was read and is on', () => {
    expect(startsWorkstreams(null)).toBe(false)
    expect(startsWorkstreams({ policy: '' })).toBe(false)
    expect(startsWorkstreams({ policy: 'off' })).toBe(false)
    expect(startsWorkstreams({ policy: 'lookups' })).toBe(true)
  })

  it('opens an empty draft ready to write on', () => {
    expect(leadingWith('Do it.', '')).toBe('Do it. ')
    expect(leadingWith('Do it.', ' \n')).toBe('Do it. ')
    // What was typed stays as written: an indented block keeps its first line's indent.
    expect(leadingWith('Do it.', '    a = 1\n    b = 2')).toBe('Do it.\n\n    a = 1\n    b = 2')
    expect(leadingWith('Do it.', 'Do it. now')).toBe('Do it. now')
  })
})
