// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { settle } from './hookHarness'
import { chatDraft, composerDrafts, draftStoreKey, sameDraftTab } from '../src/renderer/src/state/composerDrafts'
import { genuiDraftReceiver } from '../src/renderer/src/state/genuiDraftReceiver'

beforeEach(() => {
  localStorage.clear()
  ;(window as unknown as { conduit: unknown }).conduit = {}
})
const host = 'https://genui-fixture.invalid'
const otherHost = 'https://genui-other.invalid'
const key = (h: string, p: string | undefined, c: string) => draftStoreKey(h, chatDraft(p, c))

describe('draft owner migration', () => {
  it('permits only naming a previously unknown profile on the same host and chat', () => {
    expect(sameDraftTab(key(host, undefined, 'new\u0000tab'), key(host, 'beta', 'new\u0000tab'))).toBe(true)
    expect(sameDraftTab(key(host, 'beta', 'same'), key(host, 'default', 'same'))).toBe(false)
    expect(sameDraftTab(key(host, undefined, 'same'), key(otherHost, 'beta', 'same'))).toBe(false)
    expect(sameDraftTab(key(host, undefined, 'new\u0000tab'), key(host, 'beta', 'other\u0000tab'))).toBe(false)
    expect(sameDraftTab(key(host, 'beta', 'same'), key(host, undefined, 'same'))).toBe(false)
  })
})

async function setup(conversation: string) {
  const path = '../src/renderer/src/components/Composer'
  const { Composer } = await import(/* @vite-ignore */ path) as { Composer: unknown }
  const summaryPath = '../src/renderer/src/state/useStepSummaries'
  const { SummaryHost } = await import(/* @vite-ignore */ summaryPath) as { SummaryHost: import('react').Context<string> }
  const el = document.createElement('div'); document.body.append(el)
  const root = createRoot(el), onSend = vi.fn(async () => true), ack = vi.fn()
  const render = async (profile: string, h = host) => {
    act(() => root.render(createElement(SummaryHost.Provider, { value: h }, createElement(Composer as never, {
      placeholder: 'Message', running: false, disabled: false, onSend, onStop: () => undefined,
      focusKey: conversation, draftKey: chatDraft(profile, conversation)
    } as never))))
    await settle()
  }
  const text = () => el.querySelector<HTMLTextAreaElement>('#composer-input')!.value
  const type = async (value: string) => {
    const field = el.querySelector<HTMLTextAreaElement>('#composer-input')!
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, value)
      field.dispatchEvent(new Event('input', { bubbles: true }))
    }); await settle()
  }
  const focus = { host, profile: 'beta', conversation }
  const receive = genuiDraftReceiver(focus, 'epoch', composerDrafts, ack)
  const insert = async (id: string, words: string) => {
    act(() => receive({ id, epoch: 'epoch', focus, text: words })); await settle()
  }
  const cleanup = () => { act(() => root.unmount()); el.remove(); composerDrafts.dropHost(host); composerDrafts.dropHost(otherHost) }
  return { render, text, type, insert, ack, onSend, cleanup }
}

describe('actual mounted React composer receives board drafts', () => {
  it('appends a confirmed message, preserves typed words, refuses replay and never calls send', async () => {
    const f = await setup('genui-composer-one')
    try {
      await f.render('beta'); await f.type('existing text'); await f.insert('one', 'board draft'); await f.insert('one', 'replayed')
      expect(f.text()).toBe('existing text\n\nboard draft')
      expect(f.ack.mock.calls).toEqual([['one', true]])
      expect(f.onSend).not.toHaveBeenCalled()
    } finally { f.cleanup() }
  })
  it('does not move the draft or a late insertion to another named profile with the same ID', async () => {
    const f = await setup('genui-composer-two')
    try {
      await f.render('beta'); await f.insert('one', 'beta only'); await f.render('default'); expect(f.text()).toBe('')
      await f.type('default only'); await f.insert('late', 'wrong profile'); expect(f.text()).toBe('default only')
      expect(f.ack.mock.calls).toEqual([['one', true], ['late', false]])
      await f.render('beta'); expect(f.text()).toBe('beta only'); expect(f.onSend).not.toHaveBeenCalled()
    } finally { f.cleanup() }
  })
  it('does not migrate drafts across hosts with the same profile and chat ID', async () => {
    const f = await setup('genui-composer-three')
    try {
      await f.render('beta'); await f.insert('one', 'first host'); await f.render('beta', otherHost); expect(f.text()).toBe('')
      await f.insert('late', 'wrong host'); expect(f.text()).toBe(''); expect(f.ack.mock.calls).toEqual([['one', true], ['late', false]])
      await f.render('beta'); expect(f.text()).toBe('first host')
    } finally { f.cleanup() }
  })
})
