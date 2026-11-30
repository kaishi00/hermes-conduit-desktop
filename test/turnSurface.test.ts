import { describe, expect, it } from 'vitest'
import { MARKS_CAPABILITY, addTurnBrowser, marksReported, mayGoLater, refusedSend, reportBody, sendsWithMarks, sha256Hex, surfaceFor, turnBrowserOf, viewingForPlugin, type SentMarks } from '../src/renderer/src/state/turnSurface'
import { GatewayError } from '../src/renderer/src/gateway'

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
    expect(marksReported('furina', marked, takes)).toEqual({ key: 'furina', tabId: 't2' })
    // A page with no marks, a report that went without the page, and a plugin the marks were left out for: nothing went.
    expect(marksReported('furina', { ...marked, marks: [] }, takes)).toBeNull()
    expect(marksReported('furina', { tabId: 't2', url: marked.url, title: marked.title, selection: '' }, takes)).toBeNull()
    expect(marksReported('furina', null, takes)).toBeNull()
    expect(marksReported('furina', viewingForPlugin(marked, ['turn-surface-browser']), ['turn-surface-browser'])).toBeNull()
    expect(marksReported('furina', marked, ['turn-surface-browser'])).toBeNull()
    expect(JSON.stringify(reportBody('s1', 'abc', 'mac', 'typed', false, marked, true))).not.toContain('t2')
  })

  it('takes marks down once their message has gone, whichever of the report and the send ends first', () => {
    const down: SentMarks[] = []
    const sends = sendsWithMarks(marks => down.push(marks))
    const marks = { key: 'furina', tabId: 't2' }
    // The report ends, then Hermes takes the send.
    sends.reported(sends.start('s1'), marks)
    expect(down).toEqual([])
    sends.gone('s1')
    expect(down).toEqual([marks])
    // A slow report: the send was let go after 600 ms and Hermes has it before the plugin answers.
    const slow = sends.start('s1')
    sends.gone('s1')
    expect(down).toHaveLength(1)
    sends.reported(slow, { key: 'furina', tabId: 't3' })
    expect(down).toEqual([marks, { key: 'furina', tabId: 't3' }])
    // A send with no marks takes nothing down, and one that's gone is gone once.
    sends.reported(sends.start('s2'), null)
    sends.gone('s2')
    sends.gone('s1')
    expect(down).toHaveLength(2)
  })

  it('leaves the marks on the page when the send did not go', () => {
    const down: SentMarks[] = []
    const sends = sendsWithMarks(marks => down.push(marks))
    // Refused after its report: the words are back in the composer with the marks still up.
    sends.reported(sends.start('s1'), { key: 'furina', tabId: 't2' })
    sends.dropped('s1')
    sends.gone('s1')
    expect(down).toEqual([])
    // Refused before a slow report ends: what the report took stays up too.
    const slow = sends.start('s1')
    sends.dropped('s1')
    sends.reported(slow, { key: 'furina', tabId: 't2' })
    expect(down).toEqual([])
    // The next try takes them down, and the earlier send's late report takes nothing more.
    sends.reported(sends.start('s1'), { key: 'furina', tabId: 't2' })
    sends.gone('s1')
    expect(down).toEqual([{ key: 'furina', tabId: 't2' }])
    // Another chat's send doesn't take this chat's.
    sends.reported(sends.start('s1'), { key: 'furina', tabId: 't2' })
    sends.gone('s9')
    expect(down).toHaveLength(1)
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
