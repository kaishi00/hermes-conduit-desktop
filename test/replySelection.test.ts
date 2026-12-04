// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { replySelection } from '../src/renderer/src/state/replySelection'

// A selection dragged into a reply's foot takes only the reply's words, not its time (issue 1205).
describe('replySelection', () => {
  function reply(words: string): { body: Text; time: Text } {
    document.body.innerHTML = ''
    const row = document.createElement('div')
    row.className = 'assistant'
    row.dataset.key = 'r1'
    const p = document.createElement('p')
    p.textContent = words
    const foot = document.createElement('div')
    foot.className = 'reply-foot'
    const time = document.createElement('span')
    time.className = 'time'
    time.textContent = 'Yesterday 14:32'
    foot.append(time)
    row.append(p, foot)
    document.body.append(row)
    return { body: p.firstChild as Text, time: time.firstChild as Text }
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
})
