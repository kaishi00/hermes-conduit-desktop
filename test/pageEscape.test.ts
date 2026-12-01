// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'

let serve: ((request: { url: string }) => Response) | null = null
vi.mock('electron', () => ({ protocol: { handle: (_scheme: string, handler: typeof serve) => (serve = handler) } }))

const { pageUrl, servePages } = await import('../src/main/pages')

describe('Escape pressed in a page Hermes drew, shown in a frame', () => {
  it('is told to the view that shows the page, unless the page took it', async () => {
    // Once the page is clicked the keys are the frame's: Escape didn't reach a full screen view to close it (the Windows check of desktop#897).
    const told = vi.fn()
    Object.defineProperty(window, 'parent', { value: { postMessage: told }, configurable: true })
    document.body.innerHTML = '<input id="plain"><input id="own"><input id="late">'
    // The page's own use of Escape: registered before the app's script, as a page's scripts are.
    document.getElementById('own')!.addEventListener('keydown', event => event.key === 'Escape' && event.preventDefault())
    servePages()
    const html = await serve!({ url: pageUrl('<p>page</p>')! }).text()
    for (const [, code] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
      if (code!.includes('conduitPageEscape')) (0, eval)(code!)
    }
    // The page's window listener added after it loaded (from DOMContentLoaded, a deferred script): it runs after the app's.
    window.addEventListener('keydown', event => event.key === 'Escape' && (event.target as Element).id === 'late' && event.preventDefault())
    const press = (id: string, key: string) => document.getElementById(id)!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
    const after = () => new Promise(resolve => setTimeout(resolve, 0))
    press('plain', 'Escape')
    await after()
    expect(told).toHaveBeenCalledWith({ conduitPageEscape: true }, '*')
    told.mockClear()
    press('plain', 'Enter')
    press('own', 'Escape')
    press('late', 'Escape')
    await after()
    expect(told).not.toHaveBeenCalled()
  })
})
