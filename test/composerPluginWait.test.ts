// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { settle } from './hookHarness'
import { chatDraft } from '../src/renderer/src/state/composerDrafts'
import { $contributions } from '../src/renderer/src/plugins/contributions'

// A send that waits on a plugin's composer.middleware, in the composer itself (desktop#1532's reviews).
beforeEach(() => {
  localStorage.clear()
  ;(window as unknown as { conduit: unknown }).conduit = {}
})
afterEach(() => $contributions.set([]))

type Reading = { text: string; answer: (draft: { text: string } | null) => void }

/** One plugin whose middleware answers only when the test says. */
function middleware(): Reading[] {
  const readings: Reading[] = []
  $contributions.set([
    {
      id: 'tide:mw',
      pluginId: 'tide',
      source: 'plugin:tide',
      area: 'composer.middleware',
      data: { handler: (draft: { text: string }) => new Promise(answer => readings.push({ text: draft.text, answer })) }
    }
  ])
  return readings
}

async function render(root: Root, draftKey: string, sent: string[], claim: { key: string } | null = null) {
  const path = '../src/renderer/src/components/Composer'
  const { Composer } = (await import(/* @vite-ignore */ path)) as { Composer: unknown }
  act(() =>
    root.render(
      createElement(Composer as never, {
        placeholder: 'Message',
        running: false,
        disabled: false,
        onSend: (words: string) => {
          sent.push(words)
          return Promise.resolve(true)
        },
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

async function answer(reading: Reading, draft: { text: string } | null) {
  await act(async () => {
    reading.answer(draft)
    await new Promise(done => setTimeout(done, 0))
  })
  await settle()
}

function setUp() {
  const element = document.createElement('div')
  document.body.append(element)
  return { element, root: createRoot(element), sent: [] as string[] }
}

describe('a send waiting on a plugin', () => {
  it('goes with the words the plugin gave back', async () => {
    const readings = middleware()
    const { element, root, sent } = setUp()
    await render(root, chatDraft('default', 's-one'), sent)
    await type(element, 'hello')
    await send(element)
    expect(readings.map(each => each.text)).toEqual(['hello'])
    expect(sent).toEqual([])
    await answer(readings[0]!, { text: 'hello, rewritten' })
    expect(sent).toEqual(['hello, rewritten'])
    act(() => root.unmount())
  })

  it("doesn't hold back another chat's send, and doesn't go once its chat is gone from the composer", async () => {
    const readings = middleware()
    const { element, root, sent } = setUp()
    await render(root, chatDraft('default', 's-a'), sent)
    await type(element, 'for a')
    await send(element)
    await render(root, chatDraft('default', 's-b'), sent)
    await type(element, 'for b')
    await send(element)
    expect(readings.map(each => each.text)).toEqual(['for a', 'for b'])
    await answer(readings[1]!, { text: 'for b' })
    await answer(readings[0]!, { text: 'for a' })
    expect(sent).toEqual(['for b'])
    act(() => root.unmount())
  })

  it("follows its draft when a roster read names a New Chat's bot while it waits", async () => {
    const readings = middleware()
    const { element, root, sent } = setUp()
    await render(root, chatDraft('', 'new\u0000tab9'), sent)
    await type(element, 'first')
    await send(element)
    await render(root, chatDraft('nahida', 'new\u0000tab9'), sent)
    await answer(readings[0]!, { text: 'first' })
    expect(sent).toEqual(['first'])
    act(() => root.unmount())
  })
})
