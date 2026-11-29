// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import { userDid } from '../src/main/sharedBrowserBot'
import {
  SECRET_FIELD,
  SECRET_KIND,
  actOnPage,
  actionFrom,
  engineSource,
  pressedKey,
  stopped,
  type HandsAction,
  type HandsInput,
  type HandsPage,
  type HandsResult
} from '../src/main/sharedBrowserHands'
import { watchInPage } from '../src/main/sharedBrowserWatch'

describe('the bot’s action, as Hermes sends it', () => {
  it('takes each tool’s fields', () => {
    expect(actionFrom({ action: 'type', ref: ' inp-email ', text: 'a@b.c', submit: true, session_id: 's' })).toEqual({ action: { kind: 'type', ref: 'inp-email', text: 'a@b.c', submit: true } })
    expect(actionFrom({ action: 'scroll', amount: -300.7, to: 'top' })).toEqual({ action: { kind: 'scroll', amount: -300, to: 'top' } })
    expect(actionFrom({ action: 'elements', max: 40, full: true })).toEqual({ action: { kind: 'elements', max: 40, full: true } })
    expect(actionFrom({ action: 'press', selector: '#q', key: 'Enter', allow_shortcut: true })).toEqual({ action: { kind: 'press', selector: '#q', key: 'Enter', allowShortcut: true } })
    // annotate_preview's verbs, with its label as text; typing nothing is still typing.
    expect(actionFrom({ action: 'pin', ref: 'btn-buy', text: 'cheapest' })).toEqual({ action: { kind: 'pin', ref: 'btn-buy', text: 'cheapest' } })
    expect(actionFrom({ action: 'type', ref: 'inp-q', text: '' })).toEqual({ action: { kind: 'type', ref: 'inp-q', text: '' } })
  })

  it('knows the tab’s own verbs and refuses what it doesn’t know', () => {
    expect(actionFrom({ action: 'Back' })).toEqual({ nav: 'back' })
    expect(actionFrom({ action: 'reload' })).toEqual({ nav: 'reload' })
    expect(actionFrom({ action: 'vault' })).toHaveProperty('error')
    expect(actionFrom({})).toHaveProperty('error')
  })
})

describe('a key the bot presses', () => {
  it('goes by the name the input channel knows it by', () => {
    expect(pressedKey('ArrowDown')).toEqual({ keyCode: 'Down', types: false, printable: false })
    expect(pressedKey('Escape')).toEqual({ keyCode: 'Escape', types: false, printable: false })
    expect(pressedKey('Enter')).toEqual({ keyCode: 'Enter', types: true, printable: false })
    expect(pressedKey('Space')).toEqual({ keyCode: ' ', types: true, printable: false })
    expect(pressedKey('f5')).toEqual({ keyCode: 'F5', types: false, printable: false })
    expect(pressedKey('x')).toEqual({ keyCode: 'x', types: true, printable: true })
    expect(pressedKey('+')).toEqual({ keyCode: '+', types: true, printable: true })
  })

  it('takes Shift with a key, and no other chord', () => {
    expect(pressedKey('Shift+Tab')).toEqual({ keyCode: 'Tab', modifiers: ['shift'], types: false, printable: false })
    expect(pressedKey('Control+a')).toHaveProperty('error')
    expect(pressedKey('Meta+Shift+z')).toHaveProperty('error')
    expect(pressedKey('Hyper')).toHaveProperty('error')
  })
})

describe('what the bot is told', () => {
  it('names what the user did since its last action', () => {
    expect(userDid(new Set(['mouse']))).toContain('the user clicked in this page')
    expect(userDid(new Set(['scroll', 'key', 'mouse']))).toContain('the user clicked, typed and scrolled in this page')
    expect(userDid(new Set())).toBe('')
  })

  it('says why an action stopped', () => {
    expect(stopped('paused').error).toContain('paused you')
    expect(stopped('user', 'Typing stopped after 3 of 9 characters.').error).toMatch(/^Typing stopped after 3 of 9 characters\. The user started using the page/)
    expect(stopped('gone').success).toBe(false)
  })
})

// --- The engine, as it runs in a page ---------------------------------------------

type Rect = { left: number; top: number; width: number; height: number }
const rects = new WeakMap<Element, Rect>()
const at = (el: Element, rect: Rect) => rects.set(el, rect)

/** The engine as the page gets it: built from its source, with the helper it expects in scope. */
function engine(): (doc: Document, holder: Record<string, unknown>, action: Record<string, unknown>) => HandsResult {
  return new Function(`var secretKind = ${SECRET_KIND}; return ${engineSource()};`)() as ReturnType<typeof engine>
}

describe('the engine in a page', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
    // The test page has no layout: every element is given a place, on screen unless a test moves it.
    Element.prototype.getBoundingClientRect = function (this: Element) {
      const rect = rects.get(this) ?? { left: 20, top: 20, width: 120, height: 30 }
      return { ...rect, right: rect.left + rect.width, bottom: rect.top + rect.height, x: rect.left, y: rect.top, toJSON: () => rect } as DOMRect
    }
    ;(document as unknown as { elementFromPoint?: unknown }).elementFromPoint = undefined
    Object.defineProperty(window, 'scrollY', { value: 0, configurable: true })
  })

  it('survives being put into a page as source, and lists what can be used under refs that say what they are', () => {
    document.body.innerHTML = '<button id="go">Sign in</button><input placeholder="Email"><a href="/next">Next page</a>'
    const result = engine()(document, {}, { kind: 'elements' })
    expect(result.success).toBe(true)
    expect(result.elements?.map(element => element.ref)).toEqual(['btn-sign-in', 'inp-email', 'lnk-next-page'])
  })

  it('never reads a password or a card number, and never names a field after one', () => {
    document.body.innerHTML =
      '<input type="password" value="hunter2">' +
      '<input name="card" autocomplete="cc-number">' +
      '<input id="cvv" aria-label="Security code">' +
      '<input name="email" placeholder="Email">'
    const [password, card, code, email] = [...document.querySelectorAll('input')]
    card!.value = '4111111111111111'
    code!.value = '123'
    email!.value = 'eric@example.com'
    const result = engine()(document, {}, { kind: 'elements' })
    const text = JSON.stringify(result)
    expect(text).not.toContain('hunter2')
    expect(text).not.toContain('4111')
    expect(text).not.toContain('"123"')
    expect(result.elements?.map(element => [element.ref, element.value])).toEqual([
      ['inp-password', undefined],
      ['inp-card', undefined],
      ['inp-security-code', undefined],
      ['inp-email', 'eric@example.com']
    ])
    expect(password).toBeTruthy()
  })

  it('keeps a ref for what has scrolled out above the window, and drops what is placed off the page', () => {
    document.body.innerHTML = '<a id="top" href="/a">Top link</a><a id="off" href="/b">Screen reader only</a><button>Here</button>'
    const run = engine()
    const holder = {}
    expect(run(document, holder, { kind: 'elements' }).elements?.map(element => element.ref)).toEqual(['lnk-top-link', 'lnk-screen-reader-only', 'btn-here'])
    // The page scrolled 600 down: the top link is above the window, and the hidden one is off the page itself.
    Object.defineProperty(window, 'scrollY', { value: 600, configurable: true })
    at(document.getElementById('top')!, { left: 20, top: -580, width: 120, height: 30 })
    at(document.getElementById('off')!, { left: 20, top: -9999, width: 120, height: 30 })
    const after = run(document, holder, { kind: 'elements' })
    expect(after.delta?.removed).toEqual(['lnk-screen-reader-only'])
    expect(run(document, holder, { kind: 'locate', ref: 'lnk-top-link' }).success).toBe(true)
  })
})

// --- The driver, against a page that answers as one would ----------------------------

interface FakePage extends HandsPage {
  sent: HandsInput[]
  scripts: string[]
}

function fakePage(answers: { locate?: Record<string, unknown>; probe?: Record<string, unknown>; fieldLengths?: number[]; finish?: Record<string, unknown> | null } = {}): FakePage {
  const lengths = [...(answers.fieldLengths ?? [0])]
  const page: FakePage = {
    sent: [],
    scripts: [],
    run: async code => {
      const kind = code.includes('var locate =') ? 'locate' : code.includes('focused: editable') ? 'probe' : code.includes('hasStart') ? 'field' : code.includes("watch('strike')") ? 'finish' : 'other'
      page.scripts.push(kind)
      if (kind === 'locate') return JSON.stringify({ success: true, acted: 'looking at button "Buy"', point: { x: 100, y: 60 }, tag: 'BUTTON', typable: false, secret: '', ...answers.locate })
      if (kind === 'probe') return JSON.stringify({ success: true, focused: true, secret: '', tag: 'INPUT', ...answers.probe })
      if (kind === 'field') return JSON.stringify({ success: true, field: true, len: lengths.length > 1 ? lengths.shift() : lengths[0] })
      if (kind === 'finish') return answers.finish === null ? new Promise(() => undefined) : JSON.stringify({ success: true, delta: { same: 3 }, hit: { tag: 'BUTTON' }, ...answers.finish })
      return JSON.stringify({ success: true, elements: [] })
    },
    send: event => void page.sent.push(event),
    focus: () => undefined,
    loads: () => 0,
    loading: () => false,
    pointer: { x: 0, y: 0, placed: false },
    mac: false,
    who: 'Hermes'
  }
  return page
}

const live = () => new AbortController().signal
const kinds = (page: FakePage) => page.sent.map(event => event.type)

describe('the bot’s hands', () => {
  it('walks the pointer to a target and presses it for real', async () => {
    const page = fakePage()
    const result = await actOnPage(page, { kind: 'click', ref: 'btn-buy' }, live())
    expect(result).toMatchObject({ success: true, acted: 'clicked button "Buy"', delta: { same: 3 } })
    expect(result).not.toHaveProperty('hit')
    expect(kinds(page)).toEqual(['mouseMove', 'mouseMove', 'mouseMove', 'mouseDown', 'mouseUp'])
    expect(page.sent.at(-1)).toMatchObject({ x: 100, y: 60 })
    expect(page.pointer).toEqual({ x: 100, y: 60, placed: true })
  })

  it('says so when the press never reached the page', async () => {
    const result = await actOnPage(fakePage({ finish: { hit: null } }), { kind: 'click', ref: 'btn-buy' }, live())
    expect(result.success).toBe(false)
    expect(result.error).toContain('never reached the page')
  })

  it('types over what a field had, then submits', async () => {
    // Three characters in the field: selected and taken back, then empty.
    const page = fakePage({ locate: { typable: true, tag: 'INPUT' }, fieldLengths: [3, 0] })
    const result = await actOnPage(page, { kind: 'type', ref: 'inp-q', text: 'hi', submit: true }, live())
    expect(result).toMatchObject({ success: true, acted: 'typed into button "Buy" and submitted' })
    const keys = page.sent.filter((event): event is Extract<HandsInput, { keyCode: string }> => 'keyCode' in event)
    expect(keys.map(event => `${event.type}:${event.keyCode}${event.modifiers ? '+' + event.modifiers.join('') : ''}`)).toEqual([
      'keyDown:a+control',
      'keyUp:a+control',
      'keyDown:Backspace',
      'keyUp:Backspace',
      'keyDown:h',
      'char:h',
      'keyUp:h',
      'keyDown:i',
      'char:i',
      'keyUp:i',
      'keyDown:Enter',
      'char:Enter',
      'keyUp:Enter'
    ])
  })

  it('never types into a password or card field, and sends it nothing', async () => {
    const byMarkup = fakePage({ locate: { typable: true, tag: 'INPUT', secret: 'password' } })
    expect(await actOnPage(byMarkup, { kind: 'type', ref: 'inp-password', text: 'hunter2' }, live())).toEqual({ success: false, error: SECRET_FIELD })
    expect(byMarkup.sent).toEqual([])
    // A click that moved the keys into one: nothing is typed.
    const byFocus = fakePage({ locate: { typable: true, tag: 'INPUT' }, probe: { secret: 'card' } })
    expect(await actOnPage(byFocus, { kind: 'type', ref: 'inp-name', text: '4111' }, live())).toEqual({ success: false, error: SECRET_FIELD })
    expect(byFocus.sent.some(event => event.type === 'char')).toBe(false)
    // A character pressed on one is typing too; a key that types nothing isn't.
    const pressed = fakePage({ locate: { tag: 'INPUT', secret: 'password' } })
    expect((await actOnPage(pressed, { kind: 'press', ref: 'inp-password', key: 'x' }, live())).error).toBe(SECRET_FIELD)
    expect((await actOnPage(fakePage({ locate: { tag: 'INPUT', secret: 'password' } }), { kind: 'press', ref: 'inp-password', key: 'Tab' }, live())).success).toBe(true)
  })

  it('stops typing the moment the user takes over, and says how far it got', async () => {
    const stop = new AbortController()
    const page = fakePage({ locate: { typable: true, tag: 'INPUT' } })
    const send = page.send
    page.send = event => {
      send(event)
      if (event.type === 'char' && page.sent.filter(sent => sent.type === 'char').length === 4) stop.abort('user')
    }
    const result = await actOnPage(page, { kind: 'type', ref: 'inp-q', text: 'a long sentence' }, stop.signal)
    expect(result.success).toBe(false)
    expect(result.error).toMatch(/^Typing stopped after 4 of 15 characters\. The user started using the page/)
    expect(page.scripts).not.toContain('finish')
  })

  it('does nothing once paused or stopped', async () => {
    const stop = new AbortController()
    stop.abort('paused')
    const page = fakePage()
    expect((await actOnPage(page, { kind: 'click', ref: 'btn-buy' }, stop.signal)).error).toContain('paused you')
    expect(page.scripts).toEqual([])
  })

  it('doesn’t press a printable key on the page itself, or type where text doesn’t go', async () => {
    const onBody = fakePage({ locate: { tag: 'BODY' } })
    expect((await actOnPage(onBody, { kind: 'press', selector: 'body', key: 'k' }, live())).error).toContain('page shortcut')
    expect(onBody.sent).toEqual([])
    const allowed = fakePage({ locate: { tag: 'BODY' } })
    expect((await actOnPage(allowed, { kind: 'press', selector: 'body', key: 'k', allowShortcut: true }, live())).success).toBe(true)
    expect((await actOnPage(fakePage(), { kind: 'type', ref: 'btn-buy', text: 'x' }, live())).error).toContain('not a text field')
  })

  it('turns the wheel for a plain scroll', async () => {
    const page = fakePage()
    page.run = async code => {
      page.scripts.push(code.includes('scrollHeight - track') ? 'anchor' : 'finish')
      return code.includes('scrollHeight - track') ? JSON.stringify({ success: true, page: 500, span: 2000, point: { x: 200, y: 150 } }) : JSON.stringify({ success: true, delta: { same: 1 }, hit: null })
    }
    const action: HandsAction = { kind: 'scroll', amount: 240 }
    const result = await actOnPage(page, action, live())
    expect(result).toMatchObject({ success: true, acted: 'scrolled the page' })
    const wheel = page.sent.filter((event): event is Extract<HandsInput, { type: 'mouseWheel' }> => event.type === 'mouseWheel')
    // Down the page is a negative delta on the input channel.
    expect(wheel.reduce((sum, event) => sum + event.deltaY, 0)).toBe(-240)
    expect(wheel.every(event => event.x === 200 && event.y === 150)).toBe(true)
  })
})

describe('the bot’s pointer and marks', () => {
  beforeEach(() => {
    document.body.innerHTML = '<button id="buy">Buy</button>'
    document.querySelector('conduit-watch')?.remove()
    ;(window as unknown as { __conduitWatch?: unknown }).__conduitWatch = undefined
  })

  it('draws in a layer of its own that takes no input, and takes it down', () => {
    const holder = { aimed: document.getElementById('buy') }
    // Nothing to fade: nothing is built.
    watchInPage(document, holder, 'rest')
    expect(document.querySelector('conduit-watch')).toBeNull()
    watchInPage(document, holder, 'aim', undefined, 'Hermes')
    const host = document.querySelector('conduit-watch') as HTMLElement
    expect(host).not.toBeNull()
    expect(host.style.getPropertyValue('pointer-events')).toBe('none')
    expect(host.getAttribute('aria-hidden')).toBe('true')
    // Closed: the page's own script can't reach into it.
    expect(host.shadowRoot).toBeNull()
    watchInPage(document, holder, 'pin', 'cheapest')
    watchInPage(document, holder, 'strike')
    watchInPage(document, holder, 'unpin')
    watchInPage(document, holder, 'clear')
    expect(document.querySelector('conduit-watch')).toBeNull()
  })

  it('names nothing it isn’t handed, so it runs from its source', () => {
    const fromSource = new Function(`return (${watchInPage.toString()})`)() as typeof watchInPage
    fromSource(document, { aimed: document.getElementById('buy'), field: [document.getElementById('buy')!], book: [{ el: document.getElementById('buy')!, ref: 'btn-buy' }] }, 'hold')
    expect(document.querySelector('conduit-watch')).not.toBeNull()
    fromSource(document, {}, 'clear')
    expect(document.querySelector('conduit-watch')).toBeNull()
  })
})
