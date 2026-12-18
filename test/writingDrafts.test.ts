// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { forgetWritingDrafts, readWritingDraft, saveWritingDraft, writingDraftKey } from '../src/renderer/src/state/writingDrafts'
import { emptyTranscript } from '../src/renderer/src/state/transcript'

const path = '../src/renderer/src/components/Transcript.tsx'
const { Transcript } = await import(/* @vite-ignore */ path)

const HOST = 'https://one.example'
const OTHER = 'https://two.example'

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  ;(window as unknown as { conduit: unknown }).conduit = new Proxy({ platform: 'mac' } as Record<string, unknown>, {
    get: (target, key: string) => (key in target ? target[key] : () => () => {})
  })
  localStorage.clear()
  let queue = Promise.resolve()
  Object.defineProperty(navigator, 'locks', { configurable: true, value: {
    request: vi.fn((_name: string, write: () => string) => {
      const result = queue.then(write)
      queue = result.then(() => {})
      return result
    })
  } })
})

describe('writing drafts', () => {
  it('serializes separate replies and rejects competing updates across default profile aliases', async () => {
    const a = writingDraftKey('default', 'stored', 1)
    const b = writingDraftKey(undefined, 'stored', 2)
    const results = await Promise.all([
      saveWritingDraft(HOST, a, null, 'first'),
      saveWritingDraft(HOST, b, null, 'second'),
      saveWritingDraft(HOST, writingDraftKey(undefined, 'stored', 1), null, 'stale')
    ])
    expect(results).toEqual(['saved', 'saved', 'conflict'])
    expect(vi.mocked(navigator.locks.request).mock.calls.map(call => call[0])).toEqual(Array(3).fill('conduit.writingDrafts.v1.' + HOST))
    expect(readWritingDraft(HOST, a)).toBe('first')
    expect(readWritingDraft(HOST, b)).toBe('second')
  })

  it('scopes to dashboard, profile, conversation and reply; clears only removed dashboards', async () => {
    const first = writingDraftKey('my-bot', 'chat', 12)
    const otherProfile = writingDraftKey('other', 'chat', 12)
    expect(await saveWritingDraft(HOST, first, null, 'mine')).toBe('saved')
    expect(await saveWritingDraft(OTHER, first, null, 'theirs')).toBe('saved')
    expect(readWritingDraft(HOST, otherProfile)).toBeNull()
    expect(readWritingDraft(HOST, writingDraftKey('my-bot', 'new-chat', 12))).toBeNull()
    expect(readWritingDraft(HOST, writingDraftKey('my-bot', 'chat', 13))).toBeNull()
    forgetWritingDrafts([OTHER])
    expect(readWritingDraft(HOST, first)).toBeNull()
    expect(readWritingDraft(OTHER, first)).toBe('theirs')
  })

  it('does not overwrite a newer save or silently evict existing drafts', async () => {
    const key = writingDraftKey(undefined, 'chat', 1)
    expect(await saveWritingDraft(HOST, key, null, 'first')).toBe('saved')
    expect(await saveWritingDraft(HOST, key, null, 'second')).toBe('conflict')
    for (let id = 2; id <= 30; id++) expect(await saveWritingDraft(HOST, writingDraftKey(undefined, 'chat', id), null, 'existing')).toBe('saved')
    expect(await saveWritingDraft(HOST, writingDraftKey(undefined, 'chat', 31), null, 'new')).toBe('full')
    expect(readWritingDraft(HOST, key)).toBe('first')
  })

  it('opens a finished reply from its menu, saves and reopens the copy, and only queues a revision request', async () => {
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    const quote = vi.fn()
    const original = 'An original **draft** with a second paragraph.'
    const changed = 'A new draft with <script>literal text</script>.'
    const props = {
      state: { ...emptyTranscript, items: [{ kind: 'assistant' as const, key: 'a1', rowId: 12, text: original }] },
      loading: false, error: null, chatId: 'live-call', writingChatId: 'stored', writingHost: HOST, profile: 'bot', onQuote: quote
    }
    const button = (name: string) => [...host.querySelectorAll<HTMLButtonElement>('button')].find(b => (b.getAttribute('aria-label') || b.textContent?.trim()) === name)!
    const click = (name: string) => act(() => button(name).click())
    const open = () => { click('More'); click('Open writing draft') }
    act(() => root.render(createElement(Transcript, props)))
    try {
      open()
      const field = host.querySelector('textarea')!
      expect(field.value).toBe(original)
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, changed)
        field.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await act(async () => { button('Save draft').click() })
      expect(readWritingDraft(HOST, writingDraftKey('bot', 'stored', 12))).toBe(changed)
      expect(host.querySelector('.assistant .md, .assistant p')?.textContent).toContain('An original draft')
      expect(host.querySelector('script')).toBeNull()
      click('Close')
      act(() => root.render(createElement(Transcript, { ...props, chatId: 'stored', writingChatId: undefined })))
      open()
      const reopened = host.querySelector('textarea')!
      expect(reopened.value).toBe(changed)
      act(() => {
        reopened.focus()
        reopened.setSelectionRange(2, 11)
        reopened.dispatchEvent(new Event('select', { bubbles: true }))
      })
      click('Ask Hermes to revise selection')
      expect(quote).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringContaining(JSON.stringify(changed.slice(2, 11))) }))
      expect(quote).toHaveBeenCalledTimes(1)
    } finally {
      act(() => root.unmount())
      host.remove()
    }
  })

  it('does not offer a writing draft for a streaming reply', async () => {
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    const props = {
      state: { ...emptyTranscript, items: [{ kind: 'assistant' as const, key: 'a1', text: 'Still writing.', rowId: 22, streaming: true }] },
      loading: false, error: null, chatId: 'chat', writingHost: HOST
    }
    act(() => root.render(createElement(Transcript, props)))
    try {
      expect(host.querySelector('button[aria-label="More"]')).toBeNull()
    } finally {
      act(() => root.unmount())
      host.remove()
    }
  })
})
