// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'

let serve: ((request: { url: string }) => Response) | null = null
vi.mock('electron', () => ({ protocol: { handle: (_scheme: string, handler: typeof serve) => (serve = handler) } }))

const { PAGE_POLICY, pageUrl, servePages } = await import('../src/main/pages')

/** The scripts the app adds to a page it shows in a frame, run in this document. */
async function addedScripts(): Promise<void> {
  servePages()
  const answer = serve!({ url: pageUrl('<p>page</p>')! })
  expect(answer.headers.get('Content-Security-Policy')).toBe(PAGE_POLICY)
  const html = await answer.text()
  for (const [, code] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
    // The height reporter needs a frame's parent and a ResizeObserver: only the links' script is run here.
    if (code!.includes('a[href]')) (0, eval)(code!)
  }
}

describe('a link in a page Hermes drew, shown in a frame', () => {
  const opened = vi.fn()
  beforeEach(() => {
    opened.mockClear()
    ;(window as unknown as { open: unknown }).open = opened
  })

  it('opens as a new window, which the app sends to a browser, and the page stays', async () => {
    // Followed in place it loaded in the frame, the window's policy refused it, and the frame was left blank.
    document.body.innerHTML = '<a id="plain" href="https://example.com/a"><b>Read more</b></a><a id="tab" href="https://example.com/b" target="_blank">New tab</a><a id="mail" href="mailto:a@example.com">Mail</a><a id="tel" href="tel:+15551234">Call</a><a id="sms" href="sms:+15551234">Text</a>'
    await addedScripts()
    // After the page's script has had its say, the click goes nowhere: this test follows no link.
    let taken = false
    window.addEventListener('click', event => {
      taken = event.defaultPrevented
      event.preventDefault()
    })
    const click = (id: string, init: MouseEventInit = {}) => {
      document.querySelector(`#${id} b, #${id}`)!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...init }))
      return taken
    }
    expect(click('plain')).toBe(true)
    expect(opened).toHaveBeenCalledWith('https://example.com/a')
    // Mail goes the same way, to the system's app: followed in place, the frame's refused navigation went nowhere (#899).
    opened.mockClear()
    expect(click('mail')).toBe(true)
    expect(opened).toHaveBeenCalledWith('mailto:a@example.com')
    // A link that opens a window of its own already goes to the app.
    opened.mockClear()
    expect(click('tab')).toBe(false)
    for (const id of ['tel', 'sms']) expect(click(id)).toBe(true)
    expect(opened.mock.calls).toEqual([['tel:+15551234'], ['sms:+15551234']])
    opened.mockClear()
    // A click with a key held is the page's or the system's to read.
    expect(click('plain', { ctrlKey: true })).toBe(false)
    expect(opened).not.toHaveBeenCalled()
  })
})
