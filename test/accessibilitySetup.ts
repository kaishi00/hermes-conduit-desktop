/**
 * Every component a renderer test draws is checked against axe-core's rules
 * (test/axe.ts) once the test ends: a test that draws a button with no name,
 * a menu holding a search field or a focusable control inside a button fails
 * with the rule and the element. Each React root a test makes is read just
 * before it unmounts, or when the test ends if it's still drawn, so a test
 * gets the check without asking for it. What a root draws into the page
 * through a portal (a sheet, a Select's list, the model chooser) is read
 * with it: whatever else the page holds then. A test running under node
 * draws nothing and is passed over. A failing test lists every rule broken
 * in every root, not only the first. Markup a test renders to a string
 * (renderToStaticMarkup) draws no root and isn't checked: such a test can call
 * expectAccessible (test/axe.ts) on it.
 */
import { act } from 'react'
import { afterEach, expect, vi } from 'vitest'

const drawn: Element[] = []
const unmounted: string[] = []

/** What a portal drew: the page's other elements, not a root's host or what holds one. */
const portaled = () =>
  [...document.body.children].filter(el => !drawn.some(host => host === el || el.contains(host))).map(el => el.outerHTML)

vi.mock('react-dom/client', async original => {
  const client = await original<typeof import('react-dom/client')>()
  return {
    ...client,
    createRoot: (host: Element | DocumentFragment, options?: Parameters<typeof client.createRoot>[1]) => {
      const root = client.createRoot(host, options)
      if (host instanceof Element) {
        drawn.push(host)
        const unmount = root.unmount.bind(root)
        root.unmount = () => {
          if (host.innerHTML) unmounted.push(host.innerHTML)
          unmounted.push(...portaled())
          unmount()
        }
      }
      return root
    }
  }
})

afterEach(async () => {
  if (typeof document === 'undefined') return
  const still = drawn.some(host => host.innerHTML) ? portaled() : []
  const html = [...new Set([...unmounted, ...drawn.map(host => host.innerHTML), ...still].filter(Boolean))]
  drawn.length = 0
  unmounted.length = 0
  if (!html.length) return
  const { accessibilityViolations } = await import('./axe')
  const found: string[] = []
  await act(async () => {
    for (const markup of html) {
      const copy = document.createElement('div')
      copy.innerHTML = markup
      found.push(...(await accessibilityViolations(copy)))
    }
  })
  expect(found).toEqual([])
})
