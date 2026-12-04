// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { pressRecord, recordsHere, recordWithDock, RECORD_EVENT } from '../src/renderer/src/state/recordKey'

// jsdom lays nothing out, so each composer says it has a box, as a kept-away pane's still does.
function composer(parent: HTMLElement): { wrap: HTMLElement; pressed: () => number } {
  const wrap = document.createElement('div')
  wrap.className = 'composer-wrap'
  wrap.getClientRects = () => [{}] as unknown as DOMRectList
  let count = 0
  wrap.addEventListener(RECORD_EVENT, () => count++)
  parent.appendChild(wrap)
  return { wrap, pressed: () => count }
}

describe('pressRecord', () => {
  it('passes over a composer in a section kept mounted while another shows (inert)', () => {
    document.body.innerHTML = ''
    const away = document.createElement('div')
    away.inert = true
    away.setAttribute('inert', '')
    document.body.appendChild(away)
    const hidden = composer(away)
    expect(pressRecord()).toBe(false)
    expect(hidden.pressed()).toBe(0)
    const shown = composer(document.body)
    expect(pressRecord()).toBe(true)
    expect(shown.pressed()).toBe(1)
    expect(hidden.pressed()).toBe(0)
  })

  it('still reaches a recording left running in a kept-away section, so the key can end it', () => {
    document.body.innerHTML = ''
    const away = document.createElement('div')
    away.setAttribute('inert', '')
    document.body.appendChild(away)
    const hidden = composer(away)
    hidden.wrap.setAttribute('data-recording', '')
    const shown = composer(document.body)
    expect(pressRecord()).toBe(true)
    expect(hidden.pressed()).toBe(1)
    expect(shown.pressed()).toBe(0)
  })
})

describe('a recording under a docked chat', () => {
  it('is found and ended though its pane is hidden with no box', () => {
    document.body.innerHTML = ''
    expect(recordsHere()).toBe(false)
    const main = composer(document.body)
    main.wrap.getClientRects = () => [] as unknown as DOMRectList
    main.wrap.setAttribute('data-recording', '')
    expect(recordsHere()).toBe(true)
    expect(pressRecord()).toBe(true)
    expect(main.pressed()).toBe(1)
  })
})

describe('recordWithDock', () => {
  it('ends a recording here first, else asks the docked chat, else falls back to this page', async () => {
    document.body.innerHTML = ''
    const main = composer(document.body)
    const docked = vi.fn(async () => true)
    expect(await recordWithDock(docked)).toBe(true)
    expect(docked).toHaveBeenCalledTimes(1)
    expect(main.pressed()).toBe(0)
    main.wrap.setAttribute('data-recording', '')
    expect(await recordWithDock(docked)).toBe(true)
    expect(docked).toHaveBeenCalledTimes(1)
    expect(main.pressed()).toBe(1)
    main.wrap.removeAttribute('data-recording')
    expect(await recordWithDock(async () => false)).toBe(true)
    expect(main.pressed()).toBe(2)
  })
})
