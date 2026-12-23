// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { handoutHtml, validHandout } from '../src/shared/slideHandout'
import { slideText } from '../src/renderer/src/state/slideText'

const deck = (body: string) => '<!doctype html><!-- conduit:slides-v1 --><main data-conduit-deck>' + body + '</main>'
const section = (body: string) => '<section data-conduit-slide>' + body + '</section>'
const sample = { slides: [['One'], ['Two']], accent: '#225577', dark: false }

describe('text handouts', () => {
  it('uses direct slides and preserves text order, boundaries and repeated headings', () => {
    const html = deck(
      section('<h1>Day <em>one</em></h1><ul><li>East</li><li>West<br>Coast</li></ul>') +
      '<aside>' + section('Not in the deck') + '</aside>' +
      section('<h1>Day one</h1><p>Wind &amp; tide</p>')
    )
    expect(slideText(html)).toEqual([['Day one', 'East', 'West', 'Coast'], ['Day one', 'Wind & tide']])
    expect(slideText(html.replace('slides-v1', 'slides-v2'))).toEqual([])
    expect(slideText(deck('<p>ordinary</p>'))).toEqual([])
  })

  it('leaves markup, form values, hidden content and resources out of the printable copy', () => {
    const html = deck(section(
      '<h1>A</h1><script>excluded</script><style>excluded</style><textarea>excluded</textarea>' +
      '<img src="https://example.invalid/missing"><iframe>excluded</iframe><span hidden>excluded</span>' +
      '<p aria-hidden="true">excluded</p><p style="display:none">excluded</p><p>&lt;tag&gt;</p>'
    ))
    expect(slideText(html)).toEqual([['A', '<tag>']])
    const output = handoutHtml({ ...sample, accent: '</style><script>', slides: [['</h1><img src=x>', 'a & b']] })
    expect(output).not.toMatch(/<(img|script)\b|https?:/i)
    expect(output).toContain('&lt;/h1&gt;&lt;img src=x&gt;')
    expect(output).toContain('a &amp; b')
    expect(output).toContain("default-src 'none'")
  })

  it('rejects the whole deck when any slide has no text or limits are exceeded', () => {
    expect(validHandout(sample)).toBe(true)
    expect(validHandout(null)).toBe(false)
    for (const slides of [[], [['A'], []], [[42]], [['  ']], [['x'.repeat(4097)]], [Array(61).fill('x')], Array(101).fill(['x']), Array(100).fill(['x'.repeat(1201)])]) {
      expect(validHandout({ ...sample, slides })).toBe(false)
    }
  })
})
