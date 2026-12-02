// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TIP_DELAY_MS, installTooltips, placeTip } from '../src/renderer/src/state/tooltips'

const tip = () => document.querySelector<HTMLElement>('.tooltip')!
const over = (el: Element, pointerType = 'mouse') => el.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType }))
const outOfWindow = (el: Element) => el.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, pointerType: 'mouse', relatedTarget: null }))
const flush = () => vi.advanceTimersByTimeAsync(1)

let uninstall: () => void
let attach: HTMLButtonElement
let send: HTMLButtonElement
let empty: HTMLDivElement

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'requestAnimationFrame', 'cancelAnimationFrame'] })
  document.body.innerHTML = `
    <button id="attach" aria-label="Attach" title="Attach"><svg aria-hidden="true"></svg></button>
    <button id="send" title="Stop" data-tip-keys="Ctrl+. Esc"><span id="inner">■</span></button>
    <div id="empty">nothing</div>`
  attach = document.querySelector('#attach')!
  send = document.querySelector('#send')!
  empty = document.querySelector('#empty')!
  uninstall = installTooltips(document)
})

afterEach(() => {
  uninstall()
  vi.useRealTimers()
})

describe("the app's own tooltip for every title (desktop issue 1066)", () => {
  it('shows after the delay on mouse hover, with the words the title had, and gives the title back on leave', () => {
    over(attach)
    // The OS tooltip has nothing to show while the pointer is on it.
    expect(attach.getAttribute('title')).toBe('')
    expect(tip().hidden).toBe(true)
    vi.advanceTimersByTime(TIP_DELAY_MS - 1)
    expect(tip().hidden).toBe(true)
    vi.advanceTimersByTime(1)
    expect(tip().hidden).toBe(false)
    expect(tip().getAttribute('role')).toBe('tooltip')
    expect(tip().textContent).toBe('Attach')
    expect(attach.getAttribute('aria-describedby')).toBe(tip().id)

    over(empty)
    expect(tip().hidden).toBe(true)
    expect(attach.getAttribute('title')).toBe('Attach')
    expect(attach.hasAttribute('aria-describedby')).toBe(false)
  })

  it('shows key chips from data-tip-keys, and is the same control from any of its children', () => {
    over(send.querySelector('#inner')!)
    vi.advanceTimersByTime(TIP_DELAY_MS)
    expect(tip().querySelector('span')!.textContent).toBe('Stop')
    expect([...tip().querySelectorAll('kbd')].map(k => k.textContent)).toEqual(['Ctrl+.', 'Esc'])
    over(send)
    expect(tip().hidden).toBe(false)
  })

  it('moves straight to the next control once one has shown', () => {
    over(attach)
    vi.advanceTimersByTime(TIP_DELAY_MS)
    over(send)
    expect(tip().hidden).toBe(false)
    expect(tip().querySelector('span')!.textContent).toBe('Stop')
    expect(attach.getAttribute('title')).toBe('Attach')
    expect(send.getAttribute('title')).toBe('')
  })

  it('gives touch and pen nothing, and leaves their titles alone', () => {
    over(attach, 'touch')
    over(send, 'pen')
    vi.advanceTimersByTime(TIP_DELAY_MS)
    expect(tip().hidden).toBe(true)
    expect(attach.getAttribute('title')).toBe('Attach')
    expect(send.getAttribute('title')).toBe('Stop')
  })

  it('goes on a press and stays away until the control is left', () => {
    over(attach)
    vi.advanceTimersByTime(TIP_DELAY_MS)
    attach.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse' }))
    expect(tip().hidden).toBe(true)
    // Still under the pointer: no OS tooltip either.
    expect(attach.getAttribute('title')).toBe('')
    over(attach)
    vi.advanceTimersByTime(TIP_DELAY_MS)
    expect(tip().hidden).toBe(true)
    over(empty)
    over(attach)
    vi.advanceTimersByTime(TIP_DELAY_MS)
    expect(tip().hidden).toBe(false)
  })

  it('goes on Esc and when the pointer leaves the window', () => {
    over(attach)
    vi.advanceTimersByTime(TIP_DELAY_MS)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(tip().hidden).toBe(true)
    over(empty)
    over(send)
    vi.advanceTimersByTime(TIP_DELAY_MS)
    expect(tip().hidden).toBe(false)
    outOfWindow(send)
    expect(tip().hidden).toBe(true)
    expect(send.getAttribute('title')).toBe('Stop')
  })

  it('follows the page changing the title while it shows, and gives back nothing once the page removed it', async () => {
    over(send)
    vi.advanceTimersByTime(TIP_DELAY_MS)
    // As React writes a new title prop.
    send.setAttribute('title', 'Send')
    send.dataset.tipKeys = 'Enter'
    await flush()
    expect(send.getAttribute('title')).toBe('')
    expect(tip().querySelector('span')!.textContent).toBe('Send')
    expect([...tip().querySelectorAll('kbd')].map(k => k.textContent)).toEqual(['Enter'])
    over(empty)
    expect(send.getAttribute('title')).toBe('Send')

    over(attach)
    vi.advanceTimersByTime(TIP_DELAY_MS)
    // As React removes a title prop that went away.
    attach.removeAttribute('title')
    await flush()
    expect(tip().hidden).toBe(true)
    over(empty)
    expect(attach.hasAttribute('title')).toBe(false)
  })

  it('goes on the wheel and when the window loses focus', () => {
    over(attach)
    vi.advanceTimersByTime(TIP_DELAY_MS)
    document.dispatchEvent(new WheelEvent('wheel', { bubbles: true }))
    expect(tip().hidden).toBe(true)
    over(empty)
    over(send)
    vi.advanceTimersByTime(TIP_DELAY_MS)
    window.dispatchEvent(new Event('blur'))
    expect(tip().hidden).toBe(true)
  })

  it('treats a title the page empties like one it removes', async () => {
    over(attach)
    vi.advanceTimersByTime(TIP_DELAY_MS)
    attach.setAttribute('title', 'Attach a file')
    await flush()
    attach.setAttribute('title', '')
    await flush()
    expect(tip().hidden).toBe(true)
    over(empty)
    expect(attach.getAttribute('title')).toBe('')
  })

  it('shows nothing for a control gone during the delay', () => {
    over(attach)
    attach.remove()
    vi.advanceTimersByTime(TIP_DELAY_MS)
    expect(tip().hidden).toBe(true)
  })

  it('goes when its control goes', () => {
    over(attach)
    vi.advanceTimersByTime(TIP_DELAY_MS)
    attach.remove()
    vi.advanceTimersByTime(20)
    expect(tip().hidden).toBe(true)
  })

  it('shows at once on keyboard focus, keeping the title, and goes on blur', () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))
    attach.focus()
    expect(tip().hidden).toBe(false)
    expect(tip().textContent).toBe('Attach')
    expect(attach.getAttribute('title')).toBe('Attach')
    attach.blur()
    expect(tip().hidden).toBe(true)
  })

  it('shows nothing on a focus that came from a click', () => {
    attach.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse' }))
    attach.focus()
    expect(tip().hidden).toBe(true)
  })

  it("leaves a frame's title alone (the Shared browser's webview)", () => {
    document.body.insertAdjacentHTML('beforeend', '<webview id="frame" title="Page"></webview>')
    const frame = document.querySelector('#frame')!
    over(frame)
    vi.advanceTimersByTime(TIP_DELAY_MS)
    expect(tip().hidden).toBe(true)
    expect(frame.getAttribute('title')).toBe('Page')
  })

  it('takes itself and its listeners away', () => {
    over(attach)
    uninstall()
    expect(document.querySelector('.tooltip')).toBeNull()
    expect(attach.getAttribute('title')).toBe('Attach')
    uninstall = () => {}
  })
})

describe('where the tooltip sits', () => {
  const view = { width: 800, height: 600 }
  const size = { width: 100, height: 24 }

  it('sits above its control, centered', () => {
    expect(placeTip({ top: 300, bottom: 330, left: 350, width: 30 }, size, view)).toEqual({ top: 270, left: 315, side: 'above' })
  })

  it("moves below at the window's top edge", () => {
    expect(placeTip({ top: 10, bottom: 40, left: 350, width: 30 }, size, view)).toEqual({ top: 46, left: 315, side: 'below' })
  })

  it('slides in from the sides', () => {
    expect(placeTip({ top: 300, bottom: 330, left: 0, width: 30 }, size, view).left).toBe(8)
    expect(placeTip({ top: 300, bottom: 330, left: 780, width: 20 }, size, view).left).toBe(692)
  })
})
