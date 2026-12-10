// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { settle } from './hookHarness'
import { $contributions, type Contribution } from '../src/renderer/src/plugins/contributions'
import { directiveClaims, hermesDirectives, TRANSCRIPT_DIRECTIVE_AREA } from '../src/renderer/src/plugins/directives'
import { withSpokenCards } from '../src/renderer/src/state/desktopCards'

// Hermes Desktop's transcript directives: a plugin's card drawn inline in a reply where the agent addressed it.
const claim = (id: string, name: unknown, render: unknown = () => null): Contribution => ({ id, pluginId: id.split(':')[0]!, source: 'plugin:x', area: TRANSCRIPT_DIRECTIVE_AREA, data: { name, render } })

describe('directive claims', () => {
  it("use Hermes Desktop's area name", async () => {
    const sdk = '../src/renderer/src/plugins/sdk'
    expect(((await import(/* @vite-ignore */ sdk)) as { TRANSCRIPT_DIRECTIVE_AREA: string }).TRANSCRIPT_DIRECTIVE_AREA).toBe('transcript.directives')
  })

  it('give a name to the plugin that registered it first, and skip bad names, missing renders and plugins turned off', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const first = () => 'first'
    const claims = directiveClaims([
      claim('a:task', 'Task', first),
      claim('b:task', 'task'),
      claim('c:bad', 'not ok'),
      claim('d:none', 'none', 'not a function'),
      { ...claim('e:off', 'off'), enabled: false }
    ])
    expect([...claims.keys()]).toEqual(['task'])
    expect(claims.get('task')).toMatchObject({ key: 'a:task', pluginId: 'a', render: first })
    expect(warn).toHaveBeenCalledOnce()
    warn.mockRestore()
  })
})

describe("Hermes' directive shapes", () => {
  it('find ::name where a word starts, bare or with attributes in either quotes', () => {
    expect(hermesDirectives("See ::clock and ::task{id='BB-12' Title=\"x\"} now")).toEqual([
      'See ',
      { name: 'clock', attrs: {}, source: '::clock' },
      ' and ',
      { name: 'task', attrs: { id: 'BB-12', title: 'x' }, source: "::task{id='BB-12' Title=\"x\"}" },
      ' now'
    ])
  })

  it('skip a name glued to the text before it', () => {
    expect(hermesDirectives('::c and ::d', true)).toEqual(['::c and ', { name: 'd', attrs: {}, source: '::d' }])
  })

  it('leave std::vector, an unclosed brace and plain text alone', () => {
    expect(hermesDirectives('std::vector')).toBeNull()
    expect(hermesDirectives('::task{id="1"')).toBeNull()
    expect(hermesDirectives('no directive')).toBeNull()
  })
})

let root: Root
let element: HTMLElement
let Markdown: (props: { text: string }) => null
let DirectivePlace: React.Context<{ sessionId: string | null; streaming: boolean }>
beforeEach(async () => {
  ;(window as unknown as { conduit: unknown }).conduit = {}
  element = document.createElement('div')
  document.body.append(element)
  root = createRoot(element)
  const markdown = '../src/renderer/src/components/Markdown'
  const directive = '../src/renderer/src/components/PluginDirective'
  ;({ Markdown } = (await import(/* @vite-ignore */ markdown)) as { Markdown: typeof Markdown })
  ;({ DirectivePlace } = (await import(/* @vite-ignore */ directive)) as { DirectivePlace: typeof DirectivePlace })
})
afterEach(() => {
  act(() => root.unmount())
  element.remove()
  act(() => $contributions.set([]))
})

async function show(text: string, place = { sessionId: 's-1', streaming: true }) {
  act(() => root.render(createElement(DirectivePlace.Provider, { value: place }, createElement(Markdown, { text }))))
  await settle()
}

describe('a directive in a reply', () => {
  it("is drawn by the plugin that claims it, with its attributes, source, chat and streaming", async () => {
    const seen: unknown[] = []
    act(() => $contributions.set([claim('cards:task', 'task', (props: unknown) => (seen.push(props), createElement('b', { className: 'task-card' }, 'Task card')))]))
    await show('Here it is ::task{id="BB-12"} and more.')
    expect(element.querySelector('[data-plugin-directive="cards:task"] .task-card')?.textContent).toBe('Task card')
    expect(element.textContent).toContain('Here it is ')
    expect(element.textContent).toContain(' and more.')
    expect(seen.at(-1)).toEqual({ attrs: { id: 'BB-12' }, source: '::task{id="BB-12"}', streaming: true, sessionId: 's-1' })
  })

  it('draws a bare name too, and stays the text written while no plugin claims it', async () => {
    await show('Now ::clock please')
    expect(element.querySelector('[data-plugin-directive]')).toBeNull()
    expect(element.textContent).toBe('Now ::clock please')
    act(() => $contributions.set([claim('time:clock', 'clock', () => createElement('i', null, '12:00'))]))
    await settle()
    expect(element.querySelector('[data-plugin-directive="time:clock"]')?.textContent).toBe('12:00')
  })

  it("keeps Conduit's card for Hermes Desktop where no plugin claims the name", async () => {
    await show('::richui{id="ru-0123456789ab"}')
    expect(element.querySelector('.desktop-card')).not.toBeNull()
    expect(element.querySelector('[data-plugin-directive]')).toBeNull()
  })

  it('shows a mark when the card throws, and the rest of the reply stays', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    act(() => $contributions.set([claim('bad:boom', 'boom', () => { throw new Error('nope') })]))
    await show('Before ::boom{a="1"} after')
    expect(element.querySelector('.hp-state-inline')?.getAttribute('title')).toContain('nope')
    expect(element.textContent).toContain('Before')
    expect(element.textContent).toContain('after')
    error.mockRestore()
  })

  it('leaves a directive in a code span as code', async () => {
    act(() => $contributions.set([claim('cards:task', 'task', () => createElement('b', null, 'card'))]))
    await show('Write `::task{id="1"}` to show it')
    expect(element.querySelector('[data-plugin-directive]')).toBeNull()
    expect(element.querySelector('code')?.textContent).toBe('::task{id="1"}')
  })
})

describe('a directive read aloud', () => {
  it('is a card here when a plugin claims it, in any shape, and a card for Hermes Desktop otherwise', () => {
    expect(withSpokenCards('A ::task{id="1"} and ::clock.')).toBe('A (There’s a card here for Hermes Desktop.) and ::clock.')
    $contributions.set([claim('cards:task', 'task'), claim('time:clock', 'clock')])
    expect(withSpokenCards('A ::task{id="1"} and ::clock.')).toBe('A (There’s a card here.) and (There’s a card here.).')
    expect(withSpokenCards('Write `::clock` here')).toBe('Write `::clock` here')
    expect(withSpokenCards("See ::task{id='1'} now")).toBe('See (There’s a card here.) now')
  })

  it('stays as written where the reply draws it as text: a quote, a table row, indented or fenced code, wide code spans', () => {
    $contributions.set([claim('time:clock', 'clock')])
    for (const text of ['> ::clock', '| ::clock | b |\n| - | - |', '    ::clock', '~~~\n::clock\n~~~', 'Write ``::clock`` here'])
      expect(withSpokenCards(text)).toBe(text)
    // A line right under a quote continues the quote's paragraph, so it stays as written too (the drawing agrees).
    expect(withSpokenCards('> a quote\n::clock')).toBe('> a quote\n::clock')
  })
})

describe('a directive drawn, once more', () => {
  let root: Root
  let element: HTMLElement
  beforeEach(async () => {
    ;(window as unknown as { conduit: unknown }).conduit = {}
    element = document.createElement('div')
    document.body.append(element)
    root = createRoot(element)
  })
  afterEach(() => {
    act(() => root.unmount())
    element.remove()
    act(() => $contributions.set([]))
  })
  const draw = async (text: string) => {
    const markdown = '../src/renderer/src/components/Markdown'
    const { Markdown: Shown } = (await import(/* @vite-ignore */ markdown)) as { Markdown: typeof Markdown }
    act(() => root.render(createElement(Shown, { text })))
    await settle()
  }

  it('hands a quoted brace in a value as written, and keeps a name glued to another directive as text', async () => {
    const seen: unknown[] = []
    act(() => $contributions.set([claim('cards:t', 't', (props: { attrs: unknown }) => (seen.push(props.attrs), createElement('b', null, 'T'))), claim('cards:c', 'c', () => createElement('i', null, 'C'))]))
    await draw('x ::t{a="}"}::c')
    expect(seen.at(-1)).toEqual({ a: '}' })
    expect(element.querySelector('[data-plugin-directive="cards:c"]')).toBeNull()
    expect(element.textContent).toContain('::c')
  })

  it('tries again when another directive takes the place of one that threw', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    act(() => $contributions.set([claim('cards:task', 'task', (props: { attrs: { id?: string } }) => {
      if (props.attrs.id === 'bad') throw new Error('no such task')
      return createElement('b', { className: 'task' }, props.attrs.id)
    })]))
    await draw('::task{id="bad"}')
    expect(element.querySelector('.hp-state-inline')).not.toBeNull()
    await draw('::task{id="BB-1"}')
    expect(element.querySelector('.hp-state-inline')).toBeNull()
    expect(element.querySelector('.task')?.textContent).toBe('BB-1')
    quiet.mockRestore()
  })
})
