import { describe, expect, it } from 'vitest'
import { NO_PAGE, NOT_ON_SCREEN, PAUSED, USER_BUSY } from '../src/main/sharedBrowserBot'
import { MARKING_NOTE } from '../src/main/sharedBrowserMarks'
import { VOICE_NO_PAGE, VOICE_READ_NOTE, VOICE_TABS_MAX, voiceAsk, voiceDid, voiceError, voiceLook, voicePlace, voiceRead } from '../src/main/sharedBrowserVoice'
import { SEARCH_URL } from '../src/shared/sharedBrowser'

// Eric, 2026-12-01: "do you think we can somehow make this work with voice" (the shared browser), then "Yes, quick tools with a switch".
describe("what a call's voice asks of the browser", () => {
  it('reads each action, and looks when none is named', () => {
    expect(voiceAsk({ action: 'look' })).toEqual({ kind: 'look' })
    expect(voiceAsk({})).toEqual({ kind: 'look' })
    expect(voiceAsk(null)).toEqual({ kind: 'look' })
    expect(voiceAsk({ action: ' Back ' })).toEqual({ kind: 'nav', nav: 'back' })
    expect(voiceAsk({ action: 'forward' })).toEqual({ kind: 'nav', nav: 'forward' })
    expect(voiceAsk({ action: 'reload' })).toEqual({ kind: 'nav', nav: 'reload' })
  })

  it('opens an address, a site by its name, and words as a search, as the address bar does', () => {
    expect(voiceAsk({ action: 'open', url: 'https://example.com/a' })).toEqual({ kind: 'open', url: 'https://example.com/a' })
    expect(voiceAsk({ action: 'open', url: 'theverge.com' })).toEqual({ kind: 'open', url: 'https://theverge.com/' })
    expect(voiceAsk({ action: 'open', url: 'weather in new york' })).toEqual({ kind: 'open', url: `${SEARCH_URL}${encodeURIComponent('weather in new york')}` })
  })

  it('refuses an open with nothing to open, a page on this computer and what is no web page', () => {
    expect(voiceAsk({ action: 'open' })).toEqual({ error: expect.stringContaining('url') })
    expect(voiceAsk({ action: 'open', url: 'localhost:3000' })).toEqual({ error: expect.stringContaining('this computer') })
    expect(voiceAsk({ action: 'open', url: 'file:///etc/passwd' })).toEqual({ error: expect.stringContaining('web pages') })
  })

  it('scrolls down when no way is named, and only the four ways there are', () => {
    expect(voiceAsk({ action: 'scroll' })).toEqual({ kind: 'scroll', to: 'down' })
    expect(voiceAsk({ action: 'scroll', to: 'UP' })).toEqual({ kind: 'scroll', to: 'up' })
    expect(voiceAsk({ action: 'scroll', to: 'top' })).toEqual({ kind: 'scroll', to: 'top' })
    expect(voiceAsk({ action: 'scroll', to: 'bottom' })).toEqual({ kind: 'scroll', to: 'bottom' })
    expect(voiceAsk({ action: 'scroll', to: 'sideways' })).toEqual({ error: expect.stringContaining('down, up, top or bottom') })
  })

  it('reads from the start, or from where the last read ended, as a number or as the live sockets hand it over', () => {
    expect(voiceAsk({ action: 'read' })).toEqual({ kind: 'read', start: 0 })
    expect(voiceAsk({ action: 'read', start: 4000 })).toEqual({ kind: 'read', start: 4000 })
    expect(voiceAsk({ action: 'read', start: '8000' })).toEqual({ kind: 'read', start: 8000 })
    expect(voiceAsk({ action: 'read', start: -5 })).toEqual({ kind: 'read', start: 0 })
    expect(voiceAsk({ action: 'read', start: 'soon' })).toEqual({ kind: 'read', start: 0 })
  })

  it('never takes a click or typing: those are Hermes’ own', () => {
    for (const action of ['click', 'type', 'press', 'hover', 'elements']) expect(voiceAsk({ action })).toEqual({ error: expect.stringContaining('look, open, scroll, back, forward, reload and read') })
  })
})

describe("what a call's voice hears back", () => {
  const tabs = [
    { id: 'a', title: 'The Verge', url: 'https://www.theverge.com/' },
    { id: 'b', title: 'Example', url: 'https://example.com/' },
    { id: 'blank', title: '', url: '' }
  ]

  it('names the page on screen and the other tabs by title and address, never a blank tab', () => {
    expect(voiceLook({ tabs, activeId: 'a' }, true)).toEqual({
      success: true,
      page: { title: 'The Verge', address: 'https://www.theverge.com/' },
      other_tabs: [{ title: 'Example', address: 'https://example.com/' }],
      showing: true
    })
    expect(voiceLook({ tabs, activeId: 'blank', paused: true }, false)).toEqual({
      success: true,
      note: VOICE_NO_PAGE,
      other_tabs: [
        { title: 'The Verge', address: 'https://www.theverge.com/' },
        { title: 'Example', address: 'https://example.com/' }
      ],
      showing: false,
      paused: true
    })
    expect(voiceLook({ tabs: [], activeId: null }, true)).toEqual({ success: true, note: VOICE_NO_PAGE, showing: true })
  })

  it('names a page Hermes drew by its file, never by the address the app made for it', () => {
    const drawn = [{ id: 'd', title: 'Trip plan', url: 'conduit-page://abc123/trip%20plan.html' }]
    expect(voiceLook({ tabs: drawn, activeId: 'd' }, true)).toEqual({ success: true, page: { title: 'Trip plan', drawn_by_hermes: 'trip plan.html' }, showing: true })
  })

  it('names a page Hermes drew by its file after a scroll or a read too', () => {
    const drawn = 'conduit-page://abc123/trip%20plan.html'
    const moved = voiceDid({ success: true, acted: 'scrolled the page', title: 'Trip plan', url: drawn })
    expect(moved).toEqual({ success: true, did: 'scrolled the page', title: 'Trip plan', drawn_by_hermes: 'trip plan.html' })
    expect(moved).not.toHaveProperty('address')
    const read = voiceRead({ url: drawn, title: 'Trip plan', text: 'x', start: 0, end: 1, total_chars: 1 })
    expect(read).toMatchObject({ title: 'Trip plan', drawn_by_hermes: 'trip plan.html' })
    expect(read).not.toHaveProperty('address')
  })

  it('names the first few of many tabs and says how many more there are', () => {
    const many = Array.from({ length: VOICE_TABS_MAX + 4 }, (_, n) => ({ id: `t${n}`, title: `Tab ${n}`, url: `https://example.com/${n}` }))
    const look = voiceLook({ tabs: many, activeId: 't0' }, true) as { other_tabs: unknown[]; more_tabs: number }
    expect(look.other_tabs).toHaveLength(VOICE_TABS_MAX)
    expect(look.more_tabs).toBe(3)
  })

  it('says where the page stands in words', () => {
    const view = { scrollY: 0, pageHeight: 4000, height: 800, atTop: true, atBottom: false }
    expect(voicePlace(view)).toBe('at the top')
    expect(voicePlace({ ...view, scrollY: 3200, atTop: false, atBottom: true })).toBe('at the bottom')
    expect(voicePlace({ ...view, scrollY: 1600, atTop: false })).toBe('about 50% of the way down')
    expect(voicePlace({ ...view, pageHeight: 800, atBottom: true })).toBe('the whole page fits on screen')
    expect(voicePlace(undefined)).toBeUndefined()
  })

  it('tells a scroll without the page’s controls', () => {
    const scrolled = {
      success: true,
      acted: 'scrolled the page 720 px down',
      note: 'It reached the bottom after 720 px.',
      view: { scrollY: 720, pageHeight: 4000, height: 800, atTop: false, atBottom: false, inView: ['e1', 'e2'] },
      elements: [{ ref: 'e1', name: 'Buy now' }],
      title: 'Shop',
      url: 'https://example.com/shop'
    }
    expect(voiceDid(scrolled)).toEqual({ success: true, did: 'scrolled the page 720 px down', now: 'about 23% of the way down', title: 'Shop', address: 'https://example.com/shop' })
  })

  it('says a feed loaded more when its bottom wasn’t the end', () => {
    const view = { scrollY: 2600, pageHeight: 5000, height: 800, atTop: false, atBottom: false }
    expect(voiceDid({ success: true, acted: 'scrolled the page', view, grew: { from: 3400, to: 5000 } })).toEqual({ success: true, did: 'scrolled the page', now: 'about 62% of the way down', note: expect.stringContaining('loaded more') })
  })

  it('puts the bot’s refusals in words for a voice, which has no controls to look at', () => {
    expect(voiceDid({ success: false, error: PAUSED })).toEqual({ success: false, error: expect.stringContaining('paused') })
    expect(voiceError(USER_BUSY)).not.toContain('elements')
    expect(voiceError(MARKING_NOTE)).toContain('marking')
    expect(voiceError(NOT_ON_SCREEN)).toContain('Browser tab')
    expect(voiceError(NO_PAGE)).toBe(VOICE_NO_PAGE)
    expect(voiceError('Nothing scrolled: neither the wheel nor a scroll by script moved the page. view.scrollY is where the page is; try scroll with to: "bottom".')).toBe('Nothing scrolled.')
    expect(voiceError('This tab has no page to go back to.')).toBe('This tab has no page to go back to.')
  })

  it('reads a page’s text as data, and says where a long page picks up', () => {
    const read = { kind: 'url', url: 'https://example.com/a', title: 'A', text: 'x'.repeat(4000), start: 0, end: 4000, total_chars: 9000, note: 'bot note', tabs: [{ id: 'a' }] }
    const first = voiceRead(read)
    expect(first).toMatchObject({ success: true, title: 'A', address: 'https://example.com/a', more_from: 4000, total_characters: 9000 })
    expect(first.note).toContain(VOICE_READ_NOTE)
    expect(first.note).toContain('start 4000')
    expect(first).not.toHaveProperty('tabs')
    const last = voiceRead({ ...read, start: 8000, end: 9000, text: 'y'.repeat(1000) })
    expect(last).not.toHaveProperty('more_from')
    expect(last.note).toBe(VOICE_READ_NOTE)
    expect(voiceRead({ success: false, error: NO_PAGE })).toEqual({ success: false, error: VOICE_NO_PAGE })
    // Past the end of the page: said, not an empty page.
    expect(voiceRead({ ...read, start: 9000, end: 9000, text: '' })).toEqual({ success: true, text: '', note: expect.stringContaining('end of the page') })
  })
})
