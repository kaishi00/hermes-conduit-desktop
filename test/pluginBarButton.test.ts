// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { settle } from './hookHarness'
import { $contributions, type Contribution } from '../src/renderer/src/plugins/contributions'

// The rail's Plugin items button and its list, drawn (desktop#1518, the component tests desktop#1521's reviews asked for).
const item = (id: string, area: string, data: Record<string, unknown> = {}): Contribution => ({ id, pluginId: id.split(':')[0]!, source: 'plugin:x', area, data })

let root: Root
let element: HTMLElement
beforeEach(async () => {
  ;(window as unknown as { conduit: unknown }).conduit = {}
  element = document.createElement('div')
  document.body.append(element)
  root = createRoot(element)
  const path = '../src/renderer/src/components/PluginBarButton'
  const { PluginBarButton } = (await import(/* @vite-ignore */ path)) as { PluginBarButton: () => null }
  act(() => root.render(createElement(PluginBarButton)))
  await settle()
})
afterEach(() => {
  act(() => root.unmount())
  element.remove()
  act(() => $contributions.set([]))
})

const button = () => element.querySelector<HTMLButtonElement>('[data-plugin-bar]')
const list = () => element.querySelector<HTMLDivElement>('.plugin-bar-list')!
async function set(all: Contribution[]) {
  act(() => $contributions.set(all))
  await settle()
}
async function click(target: Element) {
  act(() => (target as HTMLElement).click())
  await settle()
}
async function pointerDown(target: Element) {
  act(() => void target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })))
  await settle()
}
async function escape(target: Element = document.body) {
  act(() => void target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })))
  await settle()
}

describe("the rail's Plugin items button", () => {
  it('shows only while a plugin has an item, with the sum of their counts', async () => {
    expect(button()).toBeNull()
    await set([item('a:one', 'statusBar.left', { label: 'One', badge: 2 }), item('b:two', 'titleBar.right', { label: 'Two', badge: 3 })])
    expect(button()?.querySelector('.badge')?.textContent).toBe('5')
    await set([])
    expect(button()).toBeNull()
  })

  it('opens its list, and closes it on a press outside or Escape, giving the button focus back', async () => {
    await set([item('a:one', 'statusBar.left', { label: 'One' })])
    await click(button()!)
    expect(list().hidden).toBe(false)
    await pointerDown(list())
    expect(list().hidden).toBe(false)
    await pointerDown(document.body)
    expect(list().hidden).toBe(true)
    await click(button()!)
    await escape()
    expect(list().hidden).toBe(true)
    expect(document.activeElement).toBe(button())
  })

  it("leaves the list open for a press or Escape in a plugin's own menu or dialog", async () => {
    await set([item('a:one', 'statusBar.left', { label: 'One' })])
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    document.body.append(dialog)
    await click(button()!)
    await pointerDown(dialog)
    await escape(dialog)
    expect(list().hidden).toBe(false)
    dialog.remove()
  })

  it('runs an item and closes the list; an item with lines unfolds them, and they fold again when the list reopens', async () => {
    const run = vi.fn()
    const line = vi.fn()
    await set([
      item('a:run', 'statusBar.left', { label: 'Run it', onSelect: run }),
      item('a:menu', 'statusBar.right', { label: 'More', menuItems: [{ id: 'x', label: 'A line', onSelect: line }] })
    ])
    await click(button()!)
    await click(element.querySelector('[data-plugin-bar-item="a:run"] button')!)
    expect(run).toHaveBeenCalledWith({ shiftKey: false })
    expect(list().hidden).toBe(true)
    await click(button()!)
    const more = element.querySelector('[data-plugin-bar-item="a:menu"] button')!
    await click(more)
    expect(more.getAttribute('aria-expanded')).toBe('true')
    await escape()
    await click(button()!)
    expect(element.querySelector('.plugin-bar-line')).toBeNull()
    await click(element.querySelector('[data-plugin-bar-item="a:menu"] button')!)
    await click(element.querySelector('.plugin-bar-line')!)
    expect(line).toHaveBeenCalled()
    expect(list().hidden).toBe(true)
  })

  it("marks a piece that throws inside its row, with no control inside the row's button", async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    await set([
      item('a:bad', 'statusBar.left', { label: 'Bad', icon: { notAnElement: true } }),
      item('a:good', 'statusBar.left', { label: 'Good' })
    ])
    await click(button()!)
    expect(element.querySelector('[data-plugin-bar-item="a:good"]')?.textContent).toContain('Good')
    const bad = element.querySelector('[data-plugin-bar-item="a:bad"]')!
    expect(bad.querySelector('.hp-state-inline')?.getAttribute('title')).toContain('stopped working')
    expect(bad.querySelector('.plugin-bar-row button')).toBeNull()
    quiet.mockRestore()
  })

  it("reads out a broken icon's mark, and tries again when the plugin hands over a new icon", async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    await set([item('a:bad', 'statusBar.left', { label: 'Bad', icon: { notAnElement: true } })])
    await click(button()!)
    const mark = () => element.querySelector('[data-plugin-bar-item="a:bad"] .hp-state-inline')
    expect(mark()?.getAttribute('role')).toBe('img')
    expect(mark()?.closest('[aria-hidden="true"]')).toBeNull()
    await set([item('a:bad', 'statusBar.left', { label: 'Bad', icon: 'Fixed' })])
    expect(mark()).toBeNull()
    expect(element.querySelector('[data-plugin-bar-item="a:bad"] .plugin-bar-icon [aria-hidden="true"]')?.textContent).toBe('Fixed')
    quiet.mockRestore()
  })
})
