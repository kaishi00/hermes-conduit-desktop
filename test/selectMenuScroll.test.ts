// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

// A path the node typecheck doesn't follow: the component is the renderer's, checked by tsconfig.web.json.
const path = '../src/renderer/src/components/Select'

/** What the field's box is now; the test moves it as a scroller would. */
let box = { top: 300, left: 40, width: 200, height: 32 }

const at = (next: typeof box) =>
  ({ ...next, right: next.left + next.width, bottom: next.top + next.height, x: next.left, y: next.top, toJSON: () => ({}) }) as DOMRect

/** One frame of the menu following its field, and React's update from it. */
const frame = () =>
  act(async () => {
    await new Promise(done => setTimeout(done, 30))
  })

const menu = () => document.querySelector<HTMLElement>('.conduit-select-menu')

afterEach(() => {
  for (const node of document.querySelectorAll('div')) node.remove()
})

describe('a dropdown while the page moves under it', () => {
  it('stays on its field when something else scrolls, and goes only once the field left the window', async () => {
    const { Select } = await import(/* @vite-ignore */ path)
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() =>
      root.render(
        createElement(
          Select,
          { value: 'a', onChange: () => {}, 'aria-label': 'Pick' },
          [createElement('option', { key: 'a', value: 'a' }, 'Alpha'), createElement('option', { key: 'b', value: 'b' }, 'Beta')]
        )
      )
    )
    const trigger = host.querySelector<HTMLButtonElement>('button.conduit-select')!
    Object.assign(trigger, { getBoundingClientRect: () => at(box) })
    act(() => trigger.click())
    expect(menu()).not.toBeNull()

    // A lane beside it scrolls, as the board's own wheel and momentum do: the menu is still there, on its field.
    const lane = document.createElement('div')
    document.body.appendChild(lane)
    box = { ...box, top: 260 }
    act(() => void lane.dispatchEvent(new Event('scroll')))
    await frame()
    expect(menu()).not.toBeNull()
    expect(menu()!.style.top).toBe(`${260 + 32 + 4}px`)

    // The field itself scrolls out of the window: the menu goes with it.
    box = { ...box, top: -80 }
    act(() => void lane.dispatchEvent(new Event('scroll')))
    await frame()
    expect(menu()).toBeNull()

    act(() => root.unmount())
    host.remove()
    lane.remove()
  })

  it('still closes on Escape and on a press outside it', async () => {
    const { Select } = await import(/* @vite-ignore */ path)
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() =>
      root.render(
        createElement(
          Select,
          { value: 'a', onChange: () => {}, 'aria-label': 'Pick' },
          [createElement('option', { key: 'a', value: 'a' }, 'Alpha'), createElement('option', { key: 'b', value: 'b' }, 'Beta')]
        )
      )
    )
    const trigger = host.querySelector<HTMLButtonElement>('button.conduit-select')!
    Object.assign(trigger, { getBoundingClientRect: () => at(box) })
    act(() => trigger.click())
    expect(menu()).not.toBeNull()
    act(() => void document.querySelector('[role="option"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    expect(menu()).toBeNull()

    act(() => trigger.click())
    expect(menu()).not.toBeNull()
    act(() => void document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })))
    expect(menu()).toBeNull()

    act(() => root.unmount())
    host.remove()
  })
})
