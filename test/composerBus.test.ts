// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { settle } from './hookHarness'
import { $contributions } from '../src/renderer/src/plugins/contributions'
import { $chatsOnScreen } from '../src/renderer/src/plugins/panes'
import { composerFor, composerHost, insertedDraft, joinComposerBus, noteComposerFocus, type ComposerSurface } from '../src/renderer/src/plugins/composerBus'

// Hermes Desktop's host.composer: a plugin reaches a chat's draft by its address, and nothing lands anywhere else.
const surface = (sessions: string[], primary = false, shown = true): ComposerSurface & { draft: string; sent: string[] } => {
  const s = {
    draft: '',
    sent: [] as string[],
    sessions: () => sessions,
    primary,
    visible: () => shown,
    getDraft: () => s.draft,
    setDraft: (text: string) => void (s.draft = text),
    insertText: (text: string) => void (s.draft += text),
    submit: (text: string) => (s.sent.push(text), true),
    focus: () => undefined
  }
  return s
}

const leaves: (() => void)[] = []
const join = (s: ComposerSurface) => leaves.push(joinComposerBus(s))
afterEach(() => {
  leaves.splice(0).forEach(leave => leave())
  $chatsOnScreen.set(true)
  $contributions.set([])
})

describe('the composer bus', () => {
  it('answers a session id with the composer showing that chat, the chat’s own first', () => {
    const main = surface(['live-1', 'stored-1'], true)
    const beside = surface(['live-2', 'stored-2'])
    join(main)
    join(beside)
    expect(composerFor('stored-1')).toBe(main)
    expect(composerFor('live-2')).toBe(beside)
    expect(composerFor('elsewhere')).toBeNull()
  })

  it('answers null with the box last typed in, else the chat’s own, and new only while the chat’s own has no session', () => {
    const main = surface([], true)
    const beside = surface(['live-2'])
    join(main)
    join(beside)
    expect(composerFor(null)).toBe(main)
    expect(composerFor('new')).toBe(main)
    noteComposerFocus(beside)
    expect(composerFor(null)).toBe(beside)
    const named = surface(['live-1'], true)
    leaves.shift()!()
    join(named)
    expect(composerFor('new')).toBeNull()
  })

  it('fails closed while the chats are behind another section, or the box is hidden', async () => {
    const main = surface(['live-1'], true)
    join(main)
    join(surface(['live-3'], false, false))
    $chatsOnScreen.set(false)
    expect(composerHost.submit('live-1', 'go')).toBe(false)
    expect(await composerHost.setDraft(null, 'x')).toBe(false)
    expect(await composerHost.getDraft('live-1')).toBeNull()
    $chatsOnScreen.set(true)
    expect(composerHost.submit('live-3', 'go')).toBe(false)
    expect(composerHost.submit('live-1', 'go')).toBe(true)
    expect(main.sent).toEqual(['go'])
  })

  it('refuses blank words to insert or send, and anything that is no text', async () => {
    const main = surface(['live-1'], true)
    join(main)
    expect(await composerHost.insertText('live-1', '   ')).toBe(false)
    expect(composerHost.submit('live-1', '')).toBe(false)
    expect(await composerHost.setDraft('live-1', 7 as never)).toBe(false)
    expect(await composerHost.setDraft('live-1', 'plan')).toBe(true)
    expect(await composerHost.getDraft('live-1')).toBe('plan')
  })
})

describe('words put into a draft', () => {
  it('go on their own line as a block, at the caret inline, and before the rest as a prefix', () => {
    expect(insertedDraft('hello  ', 'note', 'block')).toEqual({ text: 'hello\nnote', caret: 10 })
    expect(insertedDraft('', 'note', 'block')).toEqual({ text: 'note', caret: 4 })
    expect(insertedDraft('hello world', 'big', 'inline', 5)).toEqual({ text: 'hello big world', caret: 9 })
    expect(insertedDraft('  check this', '/memory', 'prefix')).toEqual({ text: '/memory check this', caret: 8 })
    expect(insertedDraft('', '/memory ', 'prefix')).toEqual({ text: '/memory ', caret: 8 })
  })
})

describe('the composer on the bus', () => {
  let root: Root
  let element: HTMLElement
  const sent: string[] = []
  beforeEach(() => {
    localStorage.clear()
    ;(window as unknown as { conduit: unknown }).conduit = {}
    sent.length = 0
    element = document.createElement('div')
    document.body.append(element)
    root = createRoot(element)
  })
  afterEach(() => {
    act(() => root.unmount())
    element.remove()
  })
  async function render(props: Record<string, unknown>) {
    const path = '../src/renderer/src/components/Composer'
    const { Composer } = (await import(/* @vite-ignore */ path)) as { Composer: unknown }
    act(() =>
      root.render(
        createElement(Composer as never, {
          placeholder: 'Message',
          running: false,
          disabled: false,
          onSend: (words: string) => void sent.push(words),
          onStop: () => undefined,
          focusKey: 'chat-1',
          draftKey: 'chat-1',
          ...props
        } as never)
      )
    )
    await settle()
  }
  const field = () => element.querySelector<HTMLTextAreaElement>('#composer-input')!
  const frames = () => act(async () => void (await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))))

  it('takes a plugin’s draft, insert and send by its chat’s id, and leaves the bus when it closes', async () => {
    await render({ pluginSessions: ['live-1', 'stored-1'], pluginPrimary: true })
    expect(await act(() => composerHost.setDraft('stored-1', 'plan:'))).toBe(true)
    await frames()
    expect(field().value).toBe('plan:')
    expect(await act(() => composerHost.insertText('live-1', '- tides', { mode: 'block' }))).toBe(true)
    await frames()
    expect(field().value).toBe('plan:\n- tides')
    expect(await composerHost.getDraft('live-1')).toBe('plan:\n- tides')
    expect(composerHost.submit('live-1', 'ship it')).toBe(true)
    await settle()
    expect(sent).toEqual(['ship it'])
    // The user's own draft stays.
    expect(field().value).toBe('plan:\n- tides')
    act(() => root.unmount())
    expect(composerHost.submit('live-1', 'again')).toBe(false)
    root = createRoot(element)
  })

  it('runs the plugins’ middleware on a send, and a box that passes no ids is never reached', async () => {
    $contributions.set([{ id: 'tide:mw', pluginId: 'tide', source: 'plugin:tide', area: 'composer.middleware', data: { handler: (draft: { text: string }) => ({ text: draft.text.toUpperCase() }) } }])
    await render({ pluginSessions: ['live-1'], pluginPrimary: true })
    expect(composerHost.submit('live-1', 'go')).toBe(true)
    await act(async () => void (await new Promise(done => setTimeout(done, 0))))
    expect(sent).toEqual(['GO'])
    await render({})
    expect(composerHost.submit('live-1', 'go')).toBe(false)
    expect(composerHost.submit(null, 'go')).toBe(false)
  })

  it('sends nothing when the box shows another chat by the time the middleware answers', async () => {
    let answer: (draft: { text: string }) => void = () => undefined
    $contributions.set([{ id: 'tide:mw', pluginId: 'tide', source: 'plugin:tide', area: 'composer.middleware', data: { handler: () => new Promise(done => (answer = done)) } }])
    await render({ pluginSessions: ['live-1'], pluginPrimary: true })
    expect(composerHost.submit('live-1', 'for chat one')).toBe(true)
    await render({ pluginSessions: ['live-2'], pluginPrimary: true, focusKey: 'chat-2', draftKey: 'chat-2' })
    await act(async () => {
      answer({ text: 'for chat one' })
      await new Promise(done => setTimeout(done, 0))
    })
    expect(sent).toEqual([])
  })

  it('does not answer while a docked chat covers it with display:none', async () => {
    await render({ pluginSessions: ['live-1'], pluginPrimary: true })
    element.style.display = 'none'
    expect(composerHost.submit('live-1', 'go')).toBe(false)
    expect(composerHost.submit(null, 'go')).toBe(false)
    element.style.display = ''
    expect(composerHost.submit('live-1', 'go')).toBe(true)
  })

  it('answers for the chat it shows from the very render it shows it', async () => {
    const path = '../src/renderer/src/components/Composer'
    const { Composer } = (await import(/* @vite-ignore */ path)) as { Composer: unknown }
    let during: readonly string[] | null = null
    // Reads the bus during the render that switched chats, before that render's effects run.
    const Probe = () => {
      during = composerFor('live-1')?.sessions() ?? null
      return null
    }
    const show = (chat: string) =>
      act(() =>
        root.render(
          createElement(
            'div',
            null,
            createElement(Composer as never, { placeholder: 'Message', running: false, disabled: false, onSend: (w: string) => void sent.push(w), onStop: () => undefined, focusKey: chat, draftKey: chat, pluginSessions: [chat], pluginPrimary: true } as never),
            createElement(Probe)
          )
        )
      )
    show('live-1')
    expect(composerFor('live-1')?.sessions()).toEqual(['live-1'])
    show('live-2')
    // The surface still from the old effect speaks for the chat now shown: live-1 finds no box, so its words land nowhere.
    expect(during).toBeNull()
  })

  it('stays the box last typed in when it is rebuilt with the caret in it', async () => {
    const other = surface(['live-9'], true)
    join(other)
    await render({ pluginSessions: [''], pluginPrimary: false })
    act(() => field().focus())
    expect(composerFor(null)).not.toBe(other)
    await render({ pluginSessions: ['live-2'], pluginPrimary: false })
    expect(document.activeElement).toBe(field())
    expect(composerFor(null)?.sessions()).toEqual(['live-2'])
  })

  it('focus as an app action reaches the box on screen, and is unavailable without one', async () => {
    const path = '../src/renderer/src/plugins/sdk'
    const { runAppAction } = (await import(/* @vite-ignore */ path)) as { runAppAction: (id: string) => { ok: boolean; reason?: string } }
    expect(runAppAction('composer.focus')).toMatchObject({ ok: false, reason: 'unavailable' })
    await render({ pluginSessions: ['live-1'], pluginPrimary: true })
    expect(runAppAction('composer.focus')).toEqual({ ok: true })
    expect(document.activeElement).toBe(field())
  })

  it('refuses a send while the box is disabled', async () => {
    await render({ pluginSessions: ['live-1'], pluginPrimary: true, disabled: true })
    expect(composerHost.submit('live-1', 'go')).toBe(false)
    expect(sent).toEqual([])
  })
})
