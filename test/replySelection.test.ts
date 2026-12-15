// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { replySelection } from '../src/renderer/src/state/replySelection'

// A selection dragged into a reply's foot takes only the reply's words, not its time (issue 1205).
describe('replySelection', () => {
  function reply(words: string): { body: Text; time: Text; name: Text } {
    document.body.innerHTML = ''
    const row = document.createElement('div')
    row.className = 'assistant'
    row.dataset.key = 'r1'
    const head = document.createElement('div')
    head.className = 'reply-head'
    const name = document.createElement('span')
    name.className = 'reply-name'
    name.textContent = 'Nova'
    head.append(name)
    const p = document.createElement('p')
    p.textContent = words
    const foot = document.createElement('div')
    foot.className = 'reply-foot'
    const time = document.createElement('span')
    time.className = 'time'
    time.textContent = 'Yesterday 14:32'
    foot.append(time)
    row.append(head, p, foot)
    document.body.append(row)
    return { body: p.firstChild as Text, time: time.firstChild as Text, name: name.firstChild as Text }
  }

  function select(startNode: Node, start: number, endNode: Node, end: number) {
    const range = document.createRange()
    range.setStart(startNode, start)
    range.setEnd(endNode, end)
    const selection = window.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
  }

  it('leaves the time out of a selection dragged into the foot', () => {
    const { body, time } = reply('Take the umbrella.')
    select(body, 9, time, time.length)
    expect(replySelection()).toEqual({ key: 'r1', text: 'umbrella.' })
  })

  it('keeps a selection within the words as it is', () => {
    const { body } = reply('Take the umbrella.')
    select(body, 0, body, 4)
    expect(replySelection()).toEqual({ key: 'r1', text: 'Take' })
  })

  it('takes nothing from a selection of the time alone', () => {
    const { time } = reply('Take the umbrella.')
    select(time, 0, time, time.length)
    expect(replySelection()).toBeNull()
  })

  it('says which showing of the words was selected when the reply holds them twice (issue 4524)', () => {
    const { body } = reply('Rotate the keys. Then rotate the keys.')
    select(body, 0, body, 15)
    expect(replySelection()).toEqual({ key: 'r1', text: 'Rotate the keys' })
    // Case counts: "rotate" differs, so this one is the only showing.
    select(body, 22, body, 37)
    expect(replySelection()).toEqual({ key: 'r1', text: 'rotate the keys' })
    // "the keys" twice, the second chosen.
    select(body, 29, body, 37)
    expect(replySelection()).toEqual({ key: 'r1', text: 'the keys', at: 1 })
  })

  it("leaves the bot's name out, as a passage's showings do (desktop#1897)", () => {
    const { body, name } = reply('No rush.')
    select(name, 0, name, name.length)
    expect(replySelection()).toBeNull()
    select(name, 0, body, 2)
    expect(replySelection()).toEqual({ key: 'r1', text: 'No' })
  })

  it("leaves chips and cards between the words out, keeping the words' lines (desktop#1899's review)", () => {
    document.body.innerHTML =
      '<div class="assistant" data-key="r1"><p>First line</p>' +
      '<div class="shown"><section class="shown-card"><h3>Plan</h3></section></div>' +
      '<p>Second line</p><div class="reaction-chips"><button>👍 2</button></div>' +
      '<div class="reply-foot"><span class="time">14:32</span></div></div>'
    const [first, second] = Array.from(document.querySelectorAll('p')).map(p => p.firstChild as Text)
    const chip = document.querySelector('.reaction-chips button')!.firstChild as Text
    select(first!, 0, chip, chip.length)
    expect(replySelection()).toEqual({ key: 'r1', text: 'First line\n\nSecond line' })
    const card = document.querySelector('h3')!.firstChild as Text
    select(card, 0, card, card.length)
    expect(replySelection()).toBeNull()
    select(card, 0, second!, 6)
    expect(replySelection()).toEqual({ key: 'r1', text: 'Second' })
  })

  it("leaves the other cards' chrome out, keeps table cells apart with tabs and doesn't double a paragraph's ending break (desktop#1903)", () => {
    document.body.innerHTML =
      '<div class="assistant" data-key="r1"><p>First line</p>' +
      '<div class="file-card"><span>report.pdf</span><button>Open</button></div>' +
      '<div class="page-preview"><div class="page-preview-head"><span>Page</span><button>Open full screen</button></div></div>' +
      '<pre class="page-source">A page too large to keep</pre>' +
      '<div class="work-links"><button>W3</button></div>' +
      '<span class="desktop-card-wrap"><button>A card</button></span>' +
      '<p>Second line<br></p>' +
      '<p>Third line<span class="pulse-added-line">Added to Pulse.</span></p>' +
      '<table><tr><th>Thu</th><th>9</th></tr><tr><td>Mon</td><td>3</td></tr></table>' +
      '<div class="reply-foot"><span class="time">14:32</span></div></div>'
    const first = document.querySelector('p')!.firstChild as Text
    const time = document.querySelector('.time')!.firstChild as Text
    select(first, 0, time, time.length)
    expect(replySelection()).toEqual({
      key: 'r1',
      text: 'First line\n\nSecond line\n\nThird line\n\nThu\t9\nMon\t3'
    })
    for (const selector of ['.file-card span', '.page-preview-head span', '.page-source', '.work-links button', '.desktop-card-wrap button', '.pulse-added-line']) {
      const node = document.querySelector(selector)!.firstChild as Text
      select(node, 0, node, node.length)
      expect(replySelection()).toBeNull()
    }
    const report = document.querySelector('.file-card span')!.firstChild as Text
    select(first, 0, report, report.length)
    expect(replySelection()).toEqual({ key: 'r1', text: 'First line' })
  })

  it("puts a tab for every cell boundary, crossing an empty cell (desktop#1907)", () => {
    document.body.innerHTML =
      '<div class="assistant" data-key="r1"><table><tr><td>a</td><td></td><td>c</td></tr></table>' +
      '<div class="reply-foot"><span class="time">14:32</span></div></div>'
    const a = document.querySelector('td')!.firstChild as Text
    const time = document.querySelector('.time')!.firstChild as Text
    select(a, 0, time, time.length)
    expect(replySelection()).toEqual({ key: 'r1', text: 'a\t\tc' })
  })

  it("keeps the blank lines inside a quoted code block (desktop#1903's review)", () => {
    document.body.innerHTML =
      '<div class="assistant" data-key="r1"><p>Before</p>' +
      '<pre>a\n\n\n\nb</pre><p>After</p>' +
      '<div class="reply-foot"><span class="time">14:32</span></div></div>'
    const before = document.querySelector('p')!.firstChild as Text
    const time = document.querySelector('.time')!.firstChild as Text
    select(before, 0, time, time.length)
    expect(replySelection()).toEqual({ key: 'r1', text: 'Before\n\na\n\n\n\nb\n\nAfter' })
  })
})
