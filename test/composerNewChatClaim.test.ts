// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { beforeEach, describe, expect, it } from 'vitest'
import { settle } from './hookHarness'
import { chatDraft, composerDrafts, draftStoreKey } from '../src/renderer/src/state/composerDrafts'

beforeEach(() => {
  localStorage.clear()
  ;(window as unknown as { conduit: unknown }).conduit = {}
})

type Pending = { resolve: (went: boolean) => void }

const host = ''
/** A tab's New Chat key and the key of the chat a send from it makes. */
const tabKeys = (tab: string) => ({ fresh: chatDraft('default', `new\u0000${tab}`), chat: chatDraft('default', `s-${tab}`) })
const store = (key: string) => draftStoreKey(host, key)

async function composerModule() {
  const path = '../src/renderer/src/components/Composer'
  return (await import(/* @vite-ignore */ path)) as { Composer: unknown }
}

async function render(root: Root, draftKey: string, sends: Pending[], claim: { key: string } | null = null) {
  const { Composer } = await composerModule()
  act(() =>
    root.render(
      createElement(Composer as never, {
        placeholder: 'Message',
        running: false,
        disabled: false,
        onSend: () => new Promise<boolean>(resolve => sends.push({ resolve })),
        onStop: () => undefined,
        focusKey: 'new',
        draftKey,
        draftClaim: claim
      } as never)
    )
  )
  await settle()
}

async function type(element: HTMLElement, value: string) {
  const field = element.querySelector<HTMLTextAreaElement>('#composer-input')!
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, value)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await settle()
}

async function send(element: HTMLElement) {
  act(() => element.querySelector<HTMLButtonElement>('button.send')!.click())
  await settle()
}

async function settleWith(pending: Pending, went: boolean) {
  await act(async () => {
    pending.resolve(went)
    await Promise.resolve()
  })
  await settle()
}

const field = (element: HTMLElement) => element.querySelector<HTMLTextAreaElement>('#composer-input')!.value

function setUp() {
  const element = document.createElement('div')
  document.body.append(element)
  return { element, root: createRoot(element), sends: [] as Pending[] }
}

describe("a New Chat's failed send, once the chat gets its id (desktop#1130)", () => {
  it('comes back into the chat, not the tab’s New Chat draft', async () => {
    const { fresh, chat } = tabKeys('tab1')
    const { element, root, sends } = setUp()
    await render(root, fresh, sends)
    await type(element, 'first words')
    await send(element)
    await type(element, 'second words')
    await send(element)
    expect(sends).toHaveLength(2)
    // The second send made the chat: the app names it, and its draft key moves to the chat's.
    await render(root, chat, sends, { key: chat })
    // The first send, still out, now fails: its words belong to the chat that was made.
    await settleWith(sends[0], false)
    await settleWith(sends[1], true)
    expect(field(element)).toBe('first words')
    act(() => root.unmount())
    expect(composerDrafts.peek(store(chat))?.text).toBe('first words')
    expect(composerDrafts.peek(store(fresh))).toBeNull()
    // A later New Chat in the same tab starts blank, not with the failed send's words.
    const again = setUp()
    await render(again.root, fresh, again.sends)
    expect(field(again.element)).toBe('')
    act(() => again.root.unmount())
  })

  it('keeps words typed after the send in the chat', async () => {
    const { fresh, chat } = tabKeys('tab2')
    const { element, root, sends } = setUp()
    await render(root, fresh, sends)
    await type(element, 'the send')
    await send(element)
    await type(element, 'typed while it went')
    await render(root, chat, sends, { key: chat })
    expect(field(element)).toBe('typed while it went')
    act(() => root.unmount())
    expect(composerDrafts.peek(store(chat))?.text).toBe('typed while it went')
    expect(composerDrafts.peek(store(fresh))).toBeNull()
  })

  it('leaves a composer showing another chat alone when it only gets the claim', async () => {
    const { chat } = tabKeys('tab3')
    const other = chatDraft('default', 's-other')
    const { element, root, sends } = setUp()
    await render(root, other, sends)
    await type(element, 'for another chat')
    // The claim names a chat this composer is not showing: its own chat keeps its words.
    await render(root, other, sends, { key: chat })
    expect(field(element)).toBe('for another chat')
    act(() => root.unmount())
    expect(composerDrafts.peek(store(other))?.text).toBe('for another chat')
    expect(composerDrafts.peek(store(chat))).toBeNull()
  })
})

describe('a New Chat named by a roster read while a send is out (desktop#1130 review)', () => {
  it('keeps the words on screen when only the profile of the key changes', async () => {
    const tab = 'new\u0000tab4'
    const botless = chatDraft(undefined, tab)
    const named = chatDraft('beacon', tab)
    const { element, root, sends } = setUp()
    await render(root, botless, sends)
    await type(element, 'typed before the bot was named')
    // The roster read lands: the same New Chat draft, now addressed to a bot. Nothing was typed away.
    await render(root, named, sends)
    expect(field(element)).toBe('typed before the bot was named')
    act(() => root.unmount())
    expect(composerDrafts.peek(store(named))?.text).toBe('typed before the bot was named')
    expect(composerDrafts.peek(store(botless))).toBeNull()
  })

  it('brings a refused send back into the chat it made, though its ticket kept the bot-less key', async () => {
    const tab = 'new\u0000tab5'
    const botless = chatDraft(undefined, tab)
    const named = chatDraft('beacon', tab)
    const chat = chatDraft('beacon', 's-tab5')
    const { element, root, sends } = setUp()
    await render(root, botless, sends)
    await type(element, 'the refused send')
    await send(element)
    expect(sends).toHaveLength(1)
    // The roster read names the bot while the send is still out: the key moves, the send's ticket must follow.
    await render(root, named, sends)
    await type(element, 'typed while it went')
    // The send makes the chat, and the app hands the composer the claim.
    await render(root, chat, sends, { key: chat })
    await settleWith(sends[0], false)
    // Nothing is stranded on a key no composer shows, and nothing goes back into the tab's New Chat draft.
    expect(field(element)).toBe('typed while it went\n\nthe refused send')
    act(() => root.unmount())
    expect(composerDrafts.peek(store(chat))?.text).toBe('typed while it went\n\nthe refused send')
    expect(composerDrafts.peek(store(botless))).toBeNull()
    expect(composerDrafts.peek(store(named))).toBeNull()
    const again = setUp()
    await render(again.root, named, again.sends)
    expect(field(again.element)).toBe('')
    act(() => again.root.unmount())
  })

  it('still starts blank when the tab opens another New Chat', async () => {
    const first = chatDraft(undefined, 'new\u0000tab6')
    const next = chatDraft(undefined, 'new\u0000tab7')
    const { element, root, sends } = setUp()
    await render(root, first, sends)
    await type(element, 'for the first New Chat')
    await render(root, next, sends)
    expect(field(element)).toBe('')
    act(() => root.unmount())
    expect(composerDrafts.peek(store(first))?.text).toBe('for the first New Chat')
    expect(composerDrafts.peek(store(next))).toBeNull()
  })
})
