import { describe, expect, it } from 'vitest'
import { MARKS_CAPABILITY, addTurnBrowser, marksReported, mayGoLater, refusedSend, reportBody, sendsWithMarks, sha256Hex, surfaceFor, turnBrowserOf, viewingForPlugin, type SentMarks } from '../src/renderer/src/state/turnSurface'
import { GatewayError } from '../src/renderer/src/gateway'
import { marksNamed } from '../src/shared/sharedBrowser'

describe('where a message was sent from', () => {
  it('names the Mac, and a Windows PC only for a plugin that takes it', () => {
    expect(surfaceFor('darwin', ['turn-surface'])).toBe('mac')
    expect(surfaceFor('win32', ['turn-surface'])).toBeNull()
    expect(surfaceFor('win32', ['turn-surface', 'turn-surface-windows'])).toBe('windows')
    expect(surfaceFor('darwin', [])).toBeNull()
    expect(surfaceFor('linux', ['turn-surface', 'turn-surface-windows'])).toBeNull()
  })

  it('reports the hash of the exact text, how it was entered and whether its reply is heard', async () => {
    const digest = await sha256Hex('hello')
    expect(digest).toBe('2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824')
    expect(reportBody('s1', digest, 'mac', 'typed', true)).toEqual({ session_id: 's1', text_sha256: digest, surface: 'mac', input: 'typed', heard: true })
    // A spoken message's reply is a call's: heard goes only with a typed one.
    expect(reportBody('s1', digest, 'windows', 'spoken', true)).toEqual({ session_id: 's1', text_sha256: digest, surface: 'windows', input: 'spoken' })
  })

  it('sends what the user marked on the page with it, to a plugin that takes marks', () => {
    const marks = [{ n: 1, what: 'button "Check dates"', text: 'Check dates', selector: '#book', link: 'https://cabins.example/dates' }]
    const viewing = { url: 'https://cabins.example/', title: 'Lakeside Cabins', selection: '', marks }
    expect(reportBody('s1', 'abc', 'mac', 'typed', false, viewing, true).browser).toEqual({ url: 'https://cabins.example/', title: 'Lakeside Cabins', marks })
    // No marks, no key: an older plugin's report is what it was.
    expect(reportBody('s1', 'abc', 'mac', 'typed', false, { ...viewing, marks: [] }, true).browser).toEqual({ url: 'https://cabins.example/', title: 'Lakeside Cabins' })
    // A plugin from before the marks gets the page without them.
    expect(viewingForPlugin(viewing, ['turn-surface', 'turn-surface-browser'])).toEqual({ url: 'https://cabins.example/', title: 'Lakeside Cabins', selection: '' })
    expect(viewingForPlugin(viewing, ['turn-surface-browser', MARKS_CAPABILITY])).toBe(viewing)
    expect(viewingForPlugin(null, [MARKS_CAPABILITY])).toBeNull()
  })

  const marked = { tabId: 't2', url: 'https://cabins.example/', title: 'Lakeside Cabins', selection: '', marks: [{ n: 1, what: 'button "Check dates"', text: 'Check dates', selector: '#dates' }] }

  it("says whose marks a report took, and never sends the tab's id with the message", () => {
    const takes = ['turn-surface-browser', MARKS_CAPABILITY]
    expect(marksReported('furina', marked, takes)).toEqual({ key: 'furina', tabId: 't2', marks: '1 #dates' })
    // Mark left on with nothing pinned ends with the message too: the page went, with no marks to name.
    expect(marksReported('furina', { ...marked, marks: [] }, takes)).toEqual({ key: 'furina', tabId: 't2', marks: '' })
    expect(marksReported('furina', { tabId: 't2', url: marked.url, title: marked.title, selection: '' }, takes)).toEqual({ key: 'furina', tabId: 't2', marks: '' })
    // A report that went without the page, and a plugin the marks were left out for: nothing went.
    expect(marksReported('furina', null, takes)).toBeNull()
    expect(marksReported('furina', viewingForPlugin(marked, ['turn-surface-browser']), ['turn-surface-browser'])).toBeNull()
    expect(marksReported('furina', marked, ['turn-surface-browser'])).toBeNull()
    expect(JSON.stringify(reportBody('s1', 'abc', 'mac', 'typed', false, marked, true))).not.toContain('t2')
  })

  it('names the marks a message took, so ones made since are told apart', () => {
    const a = { n: 1, selector: '#dates' }
    const b = { n: 2, selector: '#pine' }
    expect(marksNamed([a, b])).toBe(marksNamed([b, a]))
    expect(marksNamed([a])).not.toBe(marksNamed([a, b]))
    // The same number on another thing is another mark.
    expect(marksNamed([{ n: 1, selector: '#pine' }])).not.toBe(marksNamed([a]))
    expect(marksNamed([])).toBe('')
    expect(marksNamed(undefined)).toBe('')
  })

  it('takes marks down once their message has gone, whichever of the report and the send ends first', () => {
    const down: SentMarks[] = []
    const sends = sendsWithMarks(marks => down.push(marks))
    const marks = { key: 'furina', tabId: 't2', marks: '1 #dates' }
    // The report ends, then Hermes takes the send.
    sends.reported(sends.start('s1', 'is 1 on the water?', false), marks)
    expect(down).toEqual([])
    sends.gone('s1', 'is 1 on the water?')
    expect(down).toEqual([marks])
    // A slow report: the send was let go after 600 ms and Hermes has it before the plugin answers.
    const slow = sends.start('s1', 'and 2?', false)
    sends.gone('s1', 'and 2?')
    expect(down).toHaveLength(1)
    sends.reported(slow, { key: 'furina', tabId: 't3', marks: '2 #pine' })
    expect(down).toEqual([marks, { key: 'furina', tabId: 't3', marks: '2 #pine' }])
    // A send with no page takes nothing down, and one that's gone is gone once.
    sends.reported(sends.start('s2', 'hello', false), null)
    sends.gone('s2', 'hello')
    sends.gone('s1', 'and 2?')
    expect(down).toHaveLength(2)
    expect(sends.held()).toBe(0)
  })

  it('leaves the marks on the page when the send did not go', () => {
    const down: SentMarks[] = []
    const sends = sendsWithMarks(marks => down.push(marks))
    const marks = { key: 'furina', tabId: 't2', marks: '1 #dates' }
    // Refused after its report: the words are back in the composer with the marks still up.
    sends.reported(sends.start('s1', 'book 1', false), marks)
    sends.dropped('s1', 'book 1')
    sends.gone('s1', 'book 1')
    expect(down).toEqual([])
    // Refused before a slow report ends: what the report took stays up too.
    const slow = sends.start('s1', 'book 1', false)
    sends.dropped('s1', 'book 1')
    sends.reported(slow, marks)
    expect(down).toEqual([])
    // The next try takes them down, and the earlier send's late report takes nothing more.
    sends.reported(sends.start('s1', 'book 1', false), marks)
    sends.gone('s1', 'book 1')
    expect(down).toEqual([marks])
    // Another chat's send doesn't take this chat's.
    sends.reported(sends.start('s1', 'book 1', false), marks)
    sends.gone('s9', 'book 1')
    expect(down).toHaveLength(1)
  })

  it("settles each of a chat's two sends in flight by its own words", () => {
    const down: SentMarks[] = []
    const sends = sendsWithMarks(marks => down.push(marks))
    const first = { key: 'furina', tabId: 't2', marks: '1 #dates' }
    const second = { key: 'furina', tabId: 't2', marks: '1 #dates\n2 #pine' }
    // A second message starts while the first is still on its way.
    sends.reported(sends.start('s1', 'book 1', false), first)
    sends.reported(sends.start('s1', 'and hold 2', false), second)
    // The first is refused: the second's marks are still held, and come down when it goes.
    sends.dropped('s1', 'book 1')
    expect(sends.held()).toBe(1)
    sends.gone('s1', 'and hold 2')
    expect(down).toEqual([second])
    // The other way round: the first going takes only its own.
    sends.reported(sends.start('s1', 'book 1', false), first)
    sends.reported(sends.start('s1', 'and hold 2', false), second)
    sends.gone('s1', 'book 1')
    expect(down).toEqual([second, first])
    sends.dropped('s1', 'and hold 2')
    expect(down).toHaveLength(2)
    expect(sends.held()).toBe(0)
  })

  it('settles the same words sent twice each by its own send, when the caller has it (#899)', () => {
    const down: SentMarks[] = []
    const sends = sendsWithMarks(marks => down.push(marks))
    const first = { key: 'furina', tabId: 't2', marks: '1 #dates' }
    const again = { key: 'furina', tabId: 't2', marks: '1 #dates\n2 #pine' }
    const one = sends.start('s1', 'book it')
    const two = sends.start('s1', 'book it')
    sends.reported(one, first)
    sends.reported(two, again)
    // The second is refused while the first is still on its way: the first's marks stay held, for it.
    sends.dropped('s1', 'book it', two)
    expect(sends.held()).toBe(1)
    sends.gone('s1', 'book it', one)
    expect(down).toEqual([first])
    // A send already settled settles nothing else.
    sends.gone('s1', 'book it', two)
    expect(down).toEqual([first])
    expect(sends.held()).toBe(0)
  })

  it("never settles a held send for a settle that names no send, such as one whose chat had no browser (#899)", () => {
    const down: SentMarks[] = []
    const sends = sendsWithMarks(marks => down.push(marks))
    const marks = { key: 'furina', tabId: 't2', marks: '1 #dates' }
    const held = sends.start('s1', 'book it')
    sends.reported(held, marks)
    // The same words again from a pane without the page: no send was started, and it's refused, or it goes.
    sends.dropped('s1', 'book it', null)
    sends.gone('s1', 'book it', null)
    sends.dropped('s1', 'book it')
    expect(sends.held()).toBe(1)
    expect(down).toEqual([])
    // The held send's own settle still finds it, and takes its marks down.
    sends.gone('s1', 'book it', held)
    expect(down).toEqual([marks])
    expect(sends.held()).toBe(0)
  })

  it('settles an ownerless send by its order beside a held one, and leaves the held one for its own', () => {
    const down: SentMarks[] = []
    const sends = sendsWithMarks(marks => down.push(marks))
    const first = { key: 'furina', tabId: 't2', marks: '1 #dates' }
    const later = { key: 'furina', tabId: 't2', marks: '1 #dates\n2 #pine' }
    const owned = sends.start('s1', 'book it')
    sends.reported(owned, first)
    sends.reported(sends.start('s1', 'book it', false), later)
    sends.gone('s1', 'book it')
    expect(down).toEqual([later])
    sends.gone('s1', 'book it', owned)
    expect(down).toEqual([later, first])
    expect(sends.held()).toBe(0)
  })

  it('settles the same words sent twice in the order they were sent', () => {
    const down: SentMarks[] = []
    const sends = sendsWithMarks(marks => down.push(marks))
    const first = { key: 'furina', tabId: 't2', marks: '1 #dates' }
    const again = { key: 'furina', tabId: 't2', marks: '1 #dates\n2 #pine' }
    // An impatient second send of the same words, the first still on its way.
    const one = sends.start('s1', 'book 1', false)
    const two = sends.start('s1', 'book 1', false)
    expect(sends.held()).toBe(2)
    sends.reported(one, first)
    // The first goes: its marks come down, and the second's report, still to come, takes nothing down early.
    sends.gone('s1', 'book 1')
    expect(down).toEqual([first])
    sends.reported(two, again)
    expect(down).toEqual([first])
    sends.gone('s1', 'book 1')
    expect(down).toEqual([first, again])
    expect(sends.held()).toBe(0)
  })

  it("finds a chat's shared browser by the chat's session as it stands at the send", () => {
    // A new chat has no session until its first send makes one, and that send reports before the page draws again.
    let live: string | null = null
    const remove = addTurnBrowser({ session: () => live, key: 'furina', page: false })
    expect(turnBrowserOf('s1')).toBeNull()
    live = 's1'
    expect(turnBrowserOf('s1')).toMatchObject({ key: 'furina', page: false })
    // Another chat's send in the same window isn't this chat's.
    expect(turnBrowserOf('s2')).toBeNull()
    remove()
    expect(turnBrowserOf('s1')).toBeNull()
  })

  it('drops a report only for a send Hermes refused, and tries a discard again only when it may go later', () => {
    expect(refusedSend(new GatewayError('busy', 4009))).toBe(true)
    // A timeout or a dropped socket may have delivered it.
    expect(refusedSend(new Error('request timed out after 30s: prompt.submit'))).toBe(false)
    expect(refusedSend(new GatewayError('closed'))).toBe(false)
    expect(mayGoLater(new Error('offline'))).toBe(true)
    expect(mayGoLater(new GatewayError('slow', 503))).toBe(true)
    expect(mayGoLater(new GatewayError('later', 429))).toBe(true)
    expect(mayGoLater(new GatewayError('no', 400))).toBe(false)
  })
})
