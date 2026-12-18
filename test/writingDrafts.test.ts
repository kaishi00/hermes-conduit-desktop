// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Transcript } from '../src/renderer/src/components/Transcript'
import { forgetWritingDrafts, readWritingDraft, saveWritingDraft, writingDraftKey } from '../src/renderer/src/state/writingDrafts'
import { emptyTranscript } from '../src/renderer/src/state/transcript'

const HOST = 'https://one.example'
const OTHER = 'https://two.example'

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  ;(window as unknown as { conduit: unknown }).conduit = new Proxy({ platform: 'mac' } as Record<string, unknown>, {
    get: (target, key: string) => (key in target ? target[key] : () => () => {})
  })
  localStorage.clear()
})

describe('writing drafts', () => {
  it('scopes to dashboard, profile, conversation and reply; clears only removed dashboards', () => {
    const first = writingDraftKey('my-bot', 'chat', 12)
    const otherProfile = writingDraftKey('other', 'chat', 12)
    expect(saveWritingDraft(HOST, first, null, 'mine')).toBe('saved')
    expect(saveWritingDraft(OTHER, first, null, 'theirs')).toBe('saved')
    expect(readWritingDraft(HOST, otherProfile)).toBeNull()
    expect(readWritingDraft(HOST, writingDraftKey('my-bot', 'new-chat', 12))).toBeNull()
    expect(readWritingDraft(HOST, writingDraftKey('my-bot', 'chat', 13))).toBeNull()
    forgetWritingDrafts([OTHER])
    expect(readWritingDraft(HOST, first)).toBeNull()
    expect(readWritingDraft(OTHER, first)).toBe('theirs')
  })

  it('does not overwrite a newer save or silently evict existing drafts', () => {
    const key = writingDraftKey(undefined, 'chat', 1)
    expect(saveWritingDraft(HOST, key, null, 'first')).toBe('saved')
    expect(saveWritingDraft(HOST, key, null, 'second')).toBe('conflict')
    for (let id = 2; id <= 30; id++) expect(saveWritingDraft(HOST, writingDraftKey(undefined, 'chat', id), null, 'existing')).toBe('saved')
    expect(saveWritingDraft(HOST, writingDraftKey(undefined, 'chat', 31), null, 'new')).toBe('full')
    expect(readWritingDraft(HOST, key)).toBe('first')
  })

  it('opens a finished reply from its menu, saves and reopens the copy, and only queues a revision request', () => {
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    const quote = vi.fn()
    const original = 'An original **draft** with a second paragraph.'
    const changed = 'A new draft with <script>literal text</script>.'
    const props = {
      state: { ...emptyTranscript, items: [{ kind: 'assistant' as const, key: 'a1', rowId: 12, text: original }] },
      loading: false, error: null, chatId: 'chat', writingHost: HOST, profile: 'bot', onQuote: quote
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
      click('Save draft')
      expect(host.querySelector('.assistant .md, .assistant p')?.textContent).toContain('An original draft')
      expect(host.querySelector('script')).toBeNull()
      click('Close')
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

  it('does not offer a writing draft for a streaming reply', () => {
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
