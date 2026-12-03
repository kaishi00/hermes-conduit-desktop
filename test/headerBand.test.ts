// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { headerFold, HEADER_COMPACT_UNDER, HEADER_FOLDED_UNDER } from '../src/renderer/src/state/headerFold'
import { browserHeaderButton, readBrowserOpens, writeBrowserOpens } from '../src/renderer/src/state/browserButton'

describe('the chat header as the chat narrows (desktop issue 1155)', () => {
  it('keeps every button from 430 px, drops Call’s word under it and folds the rest into the menu under 330', () => {
    expect(headerFold(null)).toBe('full')
    expect(headerFold(900)).toBe('full')
    expect(headerFold(HEADER_COMPACT_UNDER)).toBe('full')
    expect(headerFold(HEADER_COMPACT_UNDER - 1)).toBe('compact')
    expect(headerFold(HEADER_FOLDED_UNDER)).toBe('compact')
    expect(headerFold(HEADER_FOLDED_UNDER - 1)).toBe('folded')
  })
})

describe('where the Browser button opens', () => {
  const ambient = (window as unknown as { conduit?: unknown }).conduit
  afterEach(() => {
    ;(window as unknown as { conduit?: unknown }).conduit = ambient
  })

  it('opens beside the chat until Settings says its own window, and back', () => {
    localStorage.clear()
    expect(readBrowserOpens()).toBe('beside')
    writeBrowserOpens('window')
    expect(readBrowserOpens()).toBe('window')
    writeBrowserOpens('beside')
    expect(readBrowserOpens()).toBe('beside')
    expect(localStorage.length).toBe(0)
  })

  it('toggles the browser beside the chat, or opens its window', () => {
    const shown: boolean[] = []
    const beside = browserHeaderButton('beside', { host: 'h', profile: 'default', botName: 'Hermes' }, { shown: false, show: open => shown.push(open) })
    expect(beside.on).toBe(false)
    beside.onClick()
    expect(shown).toEqual([true])
    const opened: unknown[] = []
    ;(window as unknown as { conduit: unknown }).conduit = { browser: { openWindow: (bot: unknown) => opened.push(bot) } }
    const own = browserHeaderButton('window', { host: 'h', profile: 'default', botName: 'Hermes' }, { shown: true, show: open => shown.push(open) })
    expect(own.on).toBeUndefined()
    own.onClick()
    expect(opened).toEqual([{ host: 'h', profile: 'default', botName: 'Hermes' }])
    expect(shown).toEqual([true])
  })
})
