/**
 * Every component a renderer test draws is checked against axe-core's rules
 * (test/axe.ts) once the test ends: a test that draws a button with no name,
 * a menu holding a search field or a focusable control inside a button fails
 * with the rule and the element. Each React root a test makes is read just
 * before it unmounts, or when the test ends if it's still drawn, so a test
 * gets the check without asking for it. A test running under node draws
 * nothing and is passed over.
 */
import { afterEach, vi } from 'vitest'

const drawn: Element[] = []
const unmounted: string[] = []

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
          unmount()
        }
      }
      return root
    }
  }
})

afterEach(async () => {
  if (typeof document === 'undefined') return
  const html = [...new Set([...unmounted, ...drawn.map(host => host.innerHTML).filter(Boolean)])]
  drawn.length = 0
  unmounted.length = 0
  if (!html.length) return
  const { expectAccessible } = await import('./axe')
  for (const markup of html) {
    const copy = document.createElement('div')
    copy.innerHTML = markup
    await expectAccessible(copy)
  }
})
