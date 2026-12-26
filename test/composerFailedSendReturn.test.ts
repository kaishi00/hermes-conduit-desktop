// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { beforeEach, describe, expect, it } from 'vitest'
import { settle } from './hookHarness'
import { DraftStore, composerDrafts, draftStoreKey } from '../src/renderer/src/state/composerDrafts'

const words = (text: string) => ({ text, attachments: [], quotes: [] })

describe('words on their way back go by their chat, not their composer (desktop#1112)', () => {
  it('keeps a failed send for its chat when no composer shows it', () => {
    const store = new DraftStore()
    store.giveBack('a', words('hello'))
    expect(store.peek('a')?.text).toBe('hello')
  })

  it('keeps something newer kept for that chat, with the words after it', () => {
    const store = new DraftStore()
    store.save('a', words('newer'))
    store.giveBack('a', words('hello'))
    expect(store.peek('a')?.text).toBe('newer\n\nhello')
  })

  it('hands them to the newest composer showing that chat, and to none once it closes', () => {
    const store = new DraftStore()
    const got: string[] = []
    const old = store.show('a', { putBack: d => got.push(`old:${d.text}`), typeIn: w => got.push(`old+${w}`) })
    const now = store.show('a', { putBack: d => got.push(`new:${d.text}`), typeIn: w => got.push(`new+${w}`) })
    store.giveBack('a', words('one'))
    store.addWords('a', 'two')
    now()
    store.giveBack('a', words('three'))
    old()
    store.giveBack('a', words('four'))
    expect(got).toEqual(['new:one', 'new+two', 'old:three'])
    expect(store.peek('a')?.text).toBe('four')
  })

  it("keeps newer files and reply, adding only the returning files it doesn't have", () => {
    const file = (id: string) => ({ id }) as never
    const reply = (id: string) => ({ id, text: id }) as never
    const store = new DraftStore()
    store.save('a', { text: '', attachments: [file('f1')], quotes: [reply('newer')] })
    store.giveBack('a', { text: 'hello', attachments: [file('f1'), file('f2')], quotes: [reply('old')] })
    const kept = store.peek('a')!
    expect(kept.text).toBe('hello')
    expect(kept.attachments.map(a => (a as { id: string }).id)).toEqual(['f1', 'f2'])
    expect((kept.quotes[0] as unknown as { id: string } | undefined)?.id).toBe('newer')
    store.save('b', words('newer'))
    store.giveBack('b', { text: 'old', attachments: [], quotes: [reply('old')] })
    expect((store.peek('b')!.quotes[0] as unknown as { id: string } | undefined)?.id).toBe('old')
  })

  it("adds a dictation's words to the kept draft when no composer shows it", () => {
    const store = new DraftStore()
    store.addWords('a', 'first')
    store.addWords('a', 'second')
    expect(store.peek('a')?.text).toBe('first second')
  })

  it("puts a dictation's words where it started in a kept draft, or in place of the live ones it left", () => {
    const store = new DraftStore()
    store.save('a', words('Please meet at noon'))
    store.addWords('a', 'the pier at', { place: { draft: 'meet at noon', at: 8 } })
    expect(store.peek('a')?.text).toBe('Please meet at the pier at noon')
    store.addWords('a', 'the old pier at', { left: 'the pier at' })
    expect(store.peek('a')?.text).toBe('Please meet at the old pier at noon')
  })
})

beforeEach(() => {
  localStorage.clear()
  ;(window as unknown as { conduit: unknown }).conduit = {}
})

type Pending = { resolve: (went: boolean) => void }

async function composerModule() {
  const path = '../src/renderer/src/components/Composer'
  return (await import(/* @vite-ignore */ path)) as { Composer: unknown }
}

async function mount(root: Root, focusKey: string, sends: Pending[]) {
  const { Composer } = await composerModule()
  act(() =>
    root.render(
      createElement(Composer as never, {
        key: focusKey,
        placeholder: 'Message',
        running: false,
        disabled: false,
        onSend: () => new Promise<boolean>(resolve => sends.push({ resolve })),
        onStop: () => undefined,
        focusKey
      } as never)
    )
  )
  await settle()
}

async function type(host: HTMLElement, value: string) {
  const field = host.querySelector<HTMLTextAreaElement>('#composer-input')!
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, value)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await settle()
}

async function send(host: HTMLElement) {
  act(() => host.querySelector<HTMLButtonElement>('button.send')!.click())
  await settle()
}

const field = (host: HTMLElement) => host.querySelector<HTMLTextAreaElement>('#composer-input')!.value

async function fail(pending: Pending) {
  await act(async () => {
    pending.resolve(false)
    await Promise.resolve()
  })
  await settle()
}

function setUp() {
  const host = document.createElement('div')
  document.body.append(host)
  return { host, root: createRoot(host), sends: [] as Pending[] }
}

describe('a send that fails after its composer closed or was replaced (desktop#1112)', () => {
  it('comes back to its chat after the composer closed', async () => {
    const { host, root, sends } = setUp()
    await mount(root, 'gone-1', sends)
    await type(host, 'lost words')
    await send(host)
    expect(field(host)).toBe('')
    act(() => root.unmount())
    await fail(sends[0])
    expect(composerDrafts.peek(draftStoreKey('', 'gone-1'))?.text).toBe('lost words')
    const again = setUp()
    await mount(again.root, 'gone-1', again.sends)
    expect(field(again.host)).toBe('lost words')
    act(() => again.root.unmount())
  })

  it('comes back into the composer that replaced it', async () => {
    const { host, root, sends } = setUp()
    await mount(root, 'replaced-1', sends)
    await type(host, 'replaced words')
    await send(host)
    act(() => root.unmount())
    const again = setUp()
    await mount(again.root, 'replaced-1', again.sends)
    expect(field(again.host)).toBe('')
    await fail(sends[0])
    expect(field(again.host)).toBe('replaced words')
    act(() => again.root.unmount())
  })

  it('comes back to its own chat after another chat opened, and is not resent', async () => {
    const { host, root, sends } = setUp()
    await mount(root, 'first-1', sends)
    await type(host, 'first words')
    await send(host)
    await mount(root, 'second-1', sends)
    await fail(sends[0])
    expect(field(host)).toBe('')
    await mount(root, 'first-1', sends)
    expect(field(host)).toBe('first words')
    expect(sends).toHaveLength(1)
    act(() => root.unmount())
  })

  it('comes back into the composer that sent it when it is still there', async () => {
    const { host, root, sends } = setUp()
    await mount(root, 'inplace-1', sends)
    await type(host, 'same place')
    await send(host)
    expect(field(host)).toBe('')
    await fail(sends[0])
    expect(field(host)).toBe('same place')
    act(() => root.unmount())
  })

  it('keeps newer words typed in the replacing composer, with the failed ones after them', async () => {
    const { host, root, sends } = setUp()
    await mount(root, 'newer-1', sends)
    await type(host, 'old words')
    await send(host)
    act(() => root.unmount())
    const again = setUp()
    await mount(again.root, 'newer-1', again.sends)
    await type(again.host, 'newer words')
    await fail(sends[0])
    expect(field(again.host)).toBe('newer words\n\nold words')
    act(() => again.root.unmount())
  })
})

describe('the draft on screen, kept as it changes (issue 4311)', () => {
  it('is in the store while the composer still shows it, so a quit keeps it, and goes once it is sent', async () => {
    const { host, root, sends } = setUp()
    await mount(root, 'shown-1', sends)
    expect(composerDrafts.peek(draftStoreKey('', 'shown-1'))).toBeNull()
    await type(host, 'still typing')
    expect(composerDrafts.peek(draftStoreKey('', 'shown-1'))?.text).toBe('still typing')
    await send(host)
    expect(composerDrafts.peek(draftStoreKey('', 'shown-1'))).toBeNull()
    act(() => root.unmount())
  })

  it('never puts the words it leaves under the chat it opens', async () => {
    const { host, root, sends } = setUp()
    await mount(root, 'leave-1', sends)
    await type(host, 'left here')
    await mount(root, 'open-1', sends)
    expect(composerDrafts.peek(draftStoreKey('', 'open-1'))).toBeNull()
    expect(composerDrafts.peek(draftStoreKey('', 'leave-1'))?.text).toBe('left here')
    act(() => root.unmount())
  })
})
