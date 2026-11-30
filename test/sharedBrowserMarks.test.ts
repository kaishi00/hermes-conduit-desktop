// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MARKING_NOTE, MAX_MARKS, MARK_TEXT_CHARS, markInPage, markLabel, marksFrom, marksScript, type PageMark } from '../src/main/sharedBrowserMarks'

/** The page's own function, as main runs it. */
const mark = (command: string, n: number | null = null) => markInPage(document, command, n, MAX_MARKS, MARK_TEXT_CHARS) as { on: boolean; marks: PageMark[] }

// The marks draw in a closed shadow root, which a page can't open: the test page's is left open to click its shield.
const attach = Element.prototype.attachShadow
let pointed: Element | null = null

const shield = () => document.querySelector('conduit-marks')!.shadowRoot!.querySelector('.shield') as HTMLElement
const boxes = () => [...document.querySelector('conduit-marks')!.shadowRoot!.querySelectorAll('.box:not(.hover)')] as HTMLElement[]

/** The user clicks at `el`, on the shield in front of it. */
function click(el: Element): MouseEvent {
  pointed = el
  const event = new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 })
  shield().dispatchEvent(event)
  return event
}

describe('the user’s marks on a page', () => {
  beforeEach(() => {
    document.body.innerHTML =
      '<h1>Lakeside Cabins</h1>' +
      '<section id="pine"><img id="shot" alt="Pine Cabin by the water" src="https://cabins.example/pine.jpg"><span class="price">$184 a night</span>' +
      '<a href="https://cabins.example/pine"><b>Pine</b> Cabin</a><button id="book">Check dates</button></section>' +
      '<section><span class="price">$229 a night</span><input id="email" value="eric@example.com" placeholder="Email"></section>' +
      '<svg id="chart"><rect id="bar"></rect></svg>'
    Element.prototype.attachShadow = function (this: Element) {
      return attach.call(this, { mode: 'open' })
    }
    ;(document as unknown as { elementsFromPoint: () => Element[] }).elementsFromPoint = () => [document.querySelector('conduit-marks')!, ...(pointed ? [pointed] : [])]
    Element.prototype.getBoundingClientRect = () => ({ left: 40, top: 60, width: 120, height: 30, right: 160, bottom: 90, x: 40, y: 60, toJSON: () => ({}) }) as DOMRect
  })

  afterEach(() => {
    mark('end')
    Element.prototype.attachShadow = attach
    pointed = null
  })

  it('draws nothing in a page that was never marked', () => {
    expect(mark('read')).toEqual({ on: false, marks: [] })
    expect(mark('off')).toEqual({ on: false, marks: [] })
    expect(document.querySelector('conduit-marks')).toBeNull()
  })

  it('pins a number on what a click lands on, and presses nothing', () => {
    expect(mark('on')).toEqual({ on: true, marks: [] })
    let pressed = 0
    document.getElementById('book')!.addEventListener('click', () => pressed++)
    const event = click(document.getElementById('book')!)
    expect(event.defaultPrevented).toBe(true)
    expect(pressed).toBe(0)
    click(document.getElementById('shot')!)
    const said = mark('read')
    expect(said.on).toBe(true)
    expect(said.marks).toEqual([
      { n: 1, what: 'button "Check dates"', text: 'Check dates', selector: '#book', link: '', image: '' },
      { n: 2, what: 'picture "Pine Cabin by the water"', text: '', selector: '#shot', link: '', image: 'https://cabins.example/pine.jpg' }
    ])
    expect(boxes().map(box => box.textContent)).toEqual(['1', '2'])
  })

  it('marks the link a click inside it means, and the whole drawing for a piece of one', () => {
    mark('on')
    click(document.querySelector('a b')!)
    click(document.getElementById('bar')!)
    const [link, drawing] = mark('read').marks
    expect(link).toMatchObject({ what: 'link "Pine Cabin"', text: 'Pine Cabin', link: 'https://cabins.example/pine' })
    expect(drawing).toMatchObject({ what: 'drawing', selector: '#chart' })
  })

  it('finds a thing with no id by its place, with no count where it is the only one of its kind', () => {
    mark('on')
    click(document.querySelectorAll('.price')[1])
    click(document.querySelector('h1')!)
    const [price, heading] = mark('read').marks
    expect(price).toMatchObject({ what: 'text "$229 a night"', selector: 'section:nth-of-type(2) > span' })
    expect(heading).toMatchObject({ what: 'heading "Lakeside Cabins"', selector: 'h1' })
    for (const one of [price, heading]) expect(document.querySelector(one.selector)).not.toBeNull()
    expect(document.querySelector(price.selector)).toBe(document.querySelectorAll('.price')[1])
  })

  it('never reads what a field holds', () => {
    mark('on')
    click(document.getElementById('email')!)
    expect(mark('read').marks[0]).toMatchObject({ what: 'field "Email"', text: '', selector: '#email' })
    expect(JSON.stringify(mark('read'))).not.toContain('eric@example.com')
  })

  it('takes a mark off at a second click or by its number, and gives the number back', () => {
    mark('on')
    const [one, two, three] = [document.getElementById('book')!, document.getElementById('shot')!, document.querySelector('h1')!]
    click(one)
    click(two)
    click(three)
    click(two)
    expect(mark('read').marks.map(found => found.n)).toEqual([1, 3])
    // The lowest number free is the next one's.
    click(document.querySelector('.price')!)
    expect(mark('read').marks.map(found => [found.n, found.selector])).toEqual([
      [1, '#book'],
      [2, '#pine > span'],
      [3, 'h1']
    ])
    expect(mark('remove', 1).marks.map(found => found.n)).toEqual([2, 3])
    expect(mark('clear')).toEqual({ on: true, marks: [] })
  })

  it('holds nine marks and no more', () => {
    document.body.innerHTML = Array.from({ length: 12 }, (_, at) => `<p id="p${at}">Line ${at}</p>`).join('')
    mark('on')
    for (const line of document.querySelectorAll('p')) click(line)
    expect(mark('read').marks.map(found => found.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9])
  })

  it('ends at Escape or Done with the marks kept, and lets go of one whose thing left the page', () => {
    mark('on')
    click(document.getElementById('book')!)
    click(document.querySelector('h1')!)
    const key = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    window.dispatchEvent(key)
    expect(key.defaultPrevented).toBe(true)
    expect(mark('read')).toMatchObject({ on: false, marks: [{ n: 1 }, { n: 2 }] })
    // Off: the shield lets the pointer through to the page again.
    expect(shield().classList.contains('on')).toBe(false)
    document.getElementById('book')!.remove()
    expect(mark('read').marks.map(found => found.n)).toEqual([2])
    expect(mark('on').on).toBe(true)
    expect(mark('off')).toMatchObject({ on: false, marks: [{ n: 2 }] })
  })

  it('takes everything down when the marks have gone with a message', () => {
    mark('on')
    click(document.getElementById('book')!)
    expect(mark('end')).toEqual({ on: false, marks: [] })
    expect(document.querySelector('conduit-marks')).toBeNull()
    expect(mark('read')).toEqual({ on: false, marks: [] })
  })

  // Eric, 2026-11-30: "i can't even figure out how to mark something". The page's right-click menu has Mark This.
  it('turns Mark on with what was right-clicked as its first mark', () => {
    const at = (el: Element | null) => {
      pointed = el
      return markInPage(document, 'at', null, MAX_MARKS, MARK_TEXT_CHARS, [10, 10]) as { on: boolean; marks: PageMark[] }
    }
    const said = at(document.querySelector('#pine b'))
    expect(said.on).toBe(true)
    // The link the right-clicked word is part of, as a click would have marked it.
    expect(said.marks).toMatchObject([{ n: 1, what: 'link "Pine Cabin"', link: 'https://cabins.example/pine' }])
    // Mark is on: the next clicks pin more.
    click(document.getElementById('book')!)
    expect(mark('read').marks.map(m => m.n)).toEqual([1, 2])
    // Mark This on something marked keeps its mark, where a click would take it off.
    expect(at(document.getElementById('book')).marks.map(m => m.n)).toEqual([1, 2])
    // A right-click on the bare page, or one with no point, turns Mark on and marks nothing.
    expect(at(document.body).marks).toHaveLength(2)
    expect((markInPage(document, 'at', null, MAX_MARKS, MARK_TEXT_CHARS) as { on: boolean; marks: PageMark[] }).marks).toHaveLength(2)
  })

  it('names nothing it isn’t handed, so it runs from its source', () => {
    const fromSource = new Function(`return (${markInPage.toString()})`)() as typeof markInPage
    expect(fromSource(document, 'on', null, MAX_MARKS, MARK_TEXT_CHARS)).toEqual({ on: true, marks: [] })
    click(document.getElementById('book')!)
    expect(fromSource(document, 'read', null, MAX_MARKS, MARK_TEXT_CHARS).marks).toHaveLength(1)
    expect(marksScript('remove', 2)).toContain('(document, "remove", 2, 9, 200)')
    expect(marksScript('read')).toContain('(document, "read", null, 9, 200)')
    expect(marksScript('at', undefined, { x: 120.4, y: 88.6 })).toContain('(document, "at", null, 9, 200, [120, 89])')
    expect(marksScript('at', undefined, { x: Number.NaN, y: 3 })).toContain('(document, "at", null, 9, 200)')
  })
})

describe('what a page says of its marks', () => {
  it('is kept to what a mark can be', () => {
    const said = marksFrom({
      on: 'yes',
      marks: [
        { n: 2, what: 'button "Buy"', text: 'Buy', selector: '#buy', link: 'javascript:alert(1)', image: 'https://shop.example/a.png' },
        { n: 2, what: 'a second 2', text: '', selector: '' },
        { n: 0, what: 'zero' },
        { n: 1.5, what: 'a half' },
        'not a mark',
        { n: 1, what: 'line one\nline two three', text: 'x'.repeat(500), selector: 's'.repeat(400), link: `https://shop.example/${'a'.repeat(600)}` }
      ]
    })
    expect(said.on).toBe(false)
    expect(said.marks.map(found => found.n)).toEqual([1, 2])
    expect(said.marks[0]).toEqual({ n: 1, what: 'line one line two three', text: 'x'.repeat(200), selector: '' })
    expect(said.marks[1]).toEqual({ n: 2, what: 'button "Buy"', text: 'Buy', selector: '#buy', image: 'https://shop.example/a.png' })
    expect(marksFrom(null)).toEqual({ on: false, marks: [] })
    expect(marksFrom({ on: true, marks: 'none' })).toEqual({ on: true, marks: [] })
    // A page that claims a hundred marks has nine.
    expect(marksFrom({ marks: Array.from({ length: 100 }, (_, at) => ({ n: (at % 9) + 1, what: 'p' })) }).marks).toHaveLength(9)
  })

  it('labels a chip with the thing’s own words, or what it is', () => {
    expect(markLabel({ what: 'button "Check dates"', text: 'Check dates' })).toBe('Check dates')
    expect(markLabel({ what: 'picture "Pine Cabin by the water"', text: '' })).toBe('Pine Cabin by the water')
    expect(markLabel({ what: 'drawing', text: '' })).toBe('drawing')
    expect(markLabel({ what: 'paragraph', text: 'w'.repeat(90) })).toHaveLength(40)
    // Cut by character: a picture of two code units is never halved.
    expect(markLabel({ what: 'paragraph', text: '🏕'.repeat(50) })).toBe('🏕'.repeat(40))
  })

  it('tells a bot that acts meanwhile to wait for the message', () => {
    expect(MARKING_NOTE).toContain('marking things on this page for you')
    expect(MARKING_NOTE).toContain('wait for it')
  })
})
