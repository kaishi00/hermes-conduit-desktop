// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import type { FunctionComponent } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { settle } from './hookHarness'

afterEach(() => {
  document.body.innerHTML = ''
})

// Imported by path, as the other component tests do: the tests' typecheck draws no JSX.
async function replyPage(): Promise<FunctionComponent<{ html: string; ready: boolean }>> {
  const path = '../src/renderer/src/components/PagePreview.tsx'
  return ((await import(/* @vite-ignore */ path)) as { ReplyPage: FunctionComponent<{ html: string; ready: boolean }> }).ReplyPage
}

function mount() {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  return { host, root }
}

describe('HTML written in a reply (#628)', () => {
  it('shows the HTML when its address is refused', async () => {
    ;(window as unknown as { conduit: unknown }).conduit = { pageUrl: () => Promise.reject(new Error('too large')) }
    const { host, root } = mount()
    await act(async () => root.render(createElement(await replyPage(), { html: '<b>Hi</b>', ready: true })))
    await settle()
    expect(host.querySelector('pre.page-source')?.textContent).toBe('<b>Hi</b>')
    act(() => root.unmount())
  })

  it('drops the last page’s address while the next one’s is asked for', async () => {
    let answer: (url: string) => void = () => {}
    const asked: string[] = []
    ;(window as unknown as { conduit: unknown }).conduit = {
      pageUrl: (html: string) => {
        asked.push(html)
        return asked.length === 1 ? Promise.resolve('about:blank#first') : new Promise<string>(resolve => (answer = resolve))
      }
    }
    const { host, root } = mount()
    await act(async () => root.render(createElement(await replyPage(), { html: '<p>one</p>', ready: true })))
    await settle()
    expect(host.innerHTML).toContain('#first')
    await act(async () => root.render(createElement(await replyPage(), { html: '<p>two</p>', ready: true })))
    await settle()
    expect(host.innerHTML).not.toContain('#first')
    await act(async () => answer('about:blank#second'))
    await settle()
    expect(host.innerHTML).toContain('#second')
    // A page in a message draws on it, with Conduit's look.
    expect(host.innerHTML).toContain('inline=1')
    act(() => root.unmount())
  })

  it('keeps the page in one frame while it is full screen, and draws the card’s again after (#899)', async () => {
    ;(window as unknown as { conduit: unknown }).conduit = { pageUrl: () => Promise.resolve('about:blank#page') }
    const { host, root } = mount()
    await act(async () => root.render(createElement(await replyPage(), { html: '<p>one</p>', ready: true })))
    await settle()
    const frames = () => document.querySelectorAll('iframe.page-frame').length
    expect(frames()).toBe(1)
    const open = [...host.querySelectorAll('button')].find(b => b.textContent === 'Open full screen')!
    act(() => open.click())
    await settle()
    expect(document.querySelector('.page-full')).not.toBeNull()
    expect(frames()).toBe(1)
    const done = [...document.querySelectorAll('.page-full button')].find(b => b.textContent === 'Done') as HTMLButtonElement
    act(() => done.click())
    await settle()
    expect(document.querySelector('.page-full')).toBeNull()
    expect(host.querySelectorAll('iframe.page-frame').length).toBe(1)
    act(() => root.unmount())
  })
})

describe("a drawn page's Escape (#899)", () => {
  it("closes for its own frame's message, and not for another window's", async () => {
    const path = '../src/renderer/src/components/PagePreview.tsx'
    const { PageFrame } = (await import(/* @vite-ignore */ path)) as { PageFrame: FunctionComponent<{ url: string; title: string; onEscape?: () => void }> }
    const { host, root } = mount()
    let escaped = 0
    act(() => root.render(createElement(PageFrame, { url: 'about:blank#page', title: 'Page', onEscape: () => escaped++ })))
    await settle()
    // Each frame's window stands in for the page in it (the test page loads none).
    const own = {} as Window
    const other = {} as Window
    Object.defineProperty(host.querySelector('iframe')!, 'contentWindow', { value: own })
    act(() => window.dispatchEvent(new MessageEvent('message', { data: { conduitPageEscape: true }, source: other })))
    expect(escaped).toBe(0)
    act(() => window.dispatchEvent(new MessageEvent('message', { data: { conduitPageEscape: false }, source: own })))
    expect(escaped).toBe(0)
    act(() => window.dispatchEvent(new MessageEvent('message', { data: { conduitPageEscape: true }, source: own })))
    expect(escaped).toBe(1)
    act(() => root.unmount())
  })
})
