import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ReactMarkdown from 'react-markdown'
import { pluginName, remarkDesktopCards, richUiContent, richUiId, segments, withSpokenCards } from '../src/renderer/src/state/desktopCards'
import { replySyntaxPlugins } from '../src/renderer/src/state/replyMarkdown'
import { withFoldsApart } from '../src/renderer/src/state/htmlInReplies'
import { withMathMarked } from '../src/renderer/src/state/replyMath'

// The reply's Markdown as Markdown.tsx draws it (the same rewrites, parser and plugin list), a card standing in for DesktopCard.
const card = ({ node }: { node?: { properties?: Record<string, unknown> } }) =>
  createElement('span', { className: 'desktop-card', 'data-genui-id': node?.properties?.dataGenuiId as string | undefined }, `${node?.properties?.dataName}:${node?.properties?.dataId}`)
const html = (text: string) =>
  renderToStaticMarkup(
    createElement(
      ReactMarkdown,
      { remarkPlugins: [...replySyntaxPlugins, remarkDesktopCards], components: { 'desktop-card': card } as object },
      withMathMarked(withFoldsApart(text))
    )
  )

describe('cards made for Hermes Desktop', () => {
  it('reads a directive only at a word’s start, with key="value" attributes', () => {
    const parts = segments('Here: ::richui{id="ru-0123456789ab" v="2"} and more')
    expect(parts[0]).toBe('Here: ')
    expect(parts[1]).toEqual({ name: 'richui', attributes: { id: 'ru-0123456789ab', v: '2' }, source: '::richui{id="ru-0123456789ab" v="2"}' })
    expect(parts[2]).toBe(' and more')
    // CSS, an empty one, no attributes and one still being written stay text.
    expect(segments('::selection{color:red}')).toEqual(['::selection{color:red}'])
    expect(segments('::richui{}')).toEqual(['::richui{}'])
    expect(segments('::richui{id="ru-0123456789ab"')).toEqual(['::richui{id="ru-0123456789ab"'])
    expect(segments('a::richui{id="x"}')).toEqual(['a::richui{id="x"}'])
  })

  it('names the plugin and takes only a well-formed hermes-rich-ui id', () => {
    expect(pluginName('richui')).toBe('hermes-rich-ui')
    expect(pluginName('charts')).toBe('charts')
    expect(richUiId({ name: 'richui', attributes: { id: 'ru-0123456789ab' }, source: '' })).toBe('ru-0123456789ab')
    expect(richUiId({ name: 'richui', attributes: { id: '../etc' }, source: '' })).toBeNull()
    expect(richUiId({ name: 'charts', attributes: { id: 'ru-0123456789ab' }, source: '' })).toBeNull()
  })

  it('shows the card’s own plain-text fallback', () => {
    const surface = (meta: unknown, components: unknown[] = []) => ({ ok: true, card: { surface: { createSurface: { dataModel: { meta }, components } } } })
    expect(richUiContent(surface({ title: ' Trip ', summary: 'Three days in Kyoto' }))).toEqual({ title: 'Trip', summary: 'Three days in Kyoto' })
    expect(richUiContent(surface({}, [{ id: 'root', title: 'Root title' }]))).toEqual({ title: 'Root title', summary: '' })
    expect(richUiContent(surface({}))).toBeNull()
    expect(richUiContent({ ok: false })).toBeNull()
  })

  it('draws a card in the reply, hides the board line, and leaves code, quotes and tables as written', () => {
    const drawn = html('Before\n\n::richui{id="ru-0123456789ab"}\n\nAfter')
    expect(drawn).toContain('<span class="desktop-card">richui:ru-0123456789ab</span>')
    expect(drawn).toContain('Before')
    expect(drawn).not.toContain('::richui')
    const board = html('Here it is.\n\n::conduit-board{id="b1"}')
    expect(board).not.toContain('conduit-board')
    expect(board).toContain('Here it is.')
    expect(html('`::richui{id="x"}`')).toContain('::richui{id=&quot;x&quot;}')
    expect(html('> ::richui{id="x"}')).not.toContain('desktop-card')
    expect(html('| a |\n| - |\n| ::richui{id="x"} |')).not.toContain('desktop-card')
  })

  it('says a card aloud and leaves the board line out', () => {
    expect(withSpokenCards('See ::richui{id="x"} now. ::conduit-board{id="b"}')).toBe('See (There’s a card here for Hermes Desktop.) now. ')
    expect(withSpokenCards('```\n::richui{id="x"}\n```')).toBe('```\n::richui{id="x"}\n```')
  })

  it('reads the reply’s tree, so speech says what the drawing draws (issue 1564)', () => {
    // A continuation line inside a list item is the item's own words, said as the drawing draws them.
    expect(html('- item\n    ::richui{id="x"}')).toContain('desktop-card')
    expect(withSpokenCards('- item\n    ::richui{id="x"}')).toBe('- item\n    (There’s a card here for Hermes Desktop.)')
    // A `|` line with no delimiter row is a paragraph, not a table row: the drawing draws the card.
    expect(html('a | b\n| ::richui{id="x"} |')).toContain('desktop-card')
    expect(withSpokenCards('a | b\n| ::richui{id="x"} |')).toBe('a | b\n| (There’s a card here for Hermes Desktop.) |')
    // A real table row stays text on both sides.
    const row = '| a | b |\n| - | - |\n| ::richui{id="x"} | y |'
    expect(html(row)).not.toContain('desktop-card')
    expect(withSpokenCards(row)).toBe(row)
    // A fence still open at the reply's end draws code, and the directive stays as written.
    expect(html('```\n::richui{id="x"}')).not.toContain('desktop-card')
    expect(withSpokenCards('```\n::richui{id="x"}')).toBe('```\n::richui{id="x"}')
    // Braces across a line break are text in the drawing too: the line break ends what a card can be.
    expect(html('::richui{\n id="x"\n}')).not.toContain('desktop-card')
    expect(withSpokenCards('::richui{\n id="x"\n}')).toBe('::richui{\n id="x"\n}')
    // A link's label is the link's text, never a card.
    expect(html('[::richui{id="x"}](https://example.com)')).not.toContain('desktop-card')
    expect(withSpokenCards('[::richui{id="x"}](https://example.com)')).toBe('[::richui{id="x"}](https://example.com)')
    // A card after a formula: the drawing rewrites the math before parsing, so speech reads the reply as written and
    // still says the card that follows (the offsets are its own).
    expect(html('Radius is $r$.\n\n::richui{id="x"}')).toContain('desktop-card')
    expect(withSpokenCards('Radius is $r$.\n\n::richui{id="x"}')).toBe('Radius is $r$.\n\n(There’s a card here for Hermes Desktop.)')
    // A line inside a compact fold: the drawing sets the fold's tag lines apart and draws the card, so speech says it.
    const fold = '<details>\n<summary>More</summary>\n::richui{id="x"}\n</details>'
    expect(html(fold)).toContain('desktop-card')
    expect(withSpokenCards(fold)).toBe('<details>\n<summary>More</summary>\n(There’s a card here for Hermes Desktop.)\n</details>')
    // Inside a fence within the fold it is code on both sides.
    const fenced = '<details>\n<summary>More</summary>\n```\n::richui{id="x"}\n```\n</details>'
    expect(html(fenced)).not.toContain('desktop-card')
    expect(withSpokenCards(fenced)).toBe(fenced)
    // A fold inside a list item keeps the reply's own prefixes, so the card is said there too.
    const listed = '- item\n  <details>\n  ::richui{id="x"}\n  </details>'
    expect(html(listed)).toContain('desktop-card')
    expect(withSpokenCards(listed)).toBe('- item\n  <details>\n  (There’s a card here for Hermes Desktop.)\n  </details>')
    // A line after the fold's closing tag in the same HTML block is Markdown for the drawing, and said too.
    const after = '<details>\n<summary>More</summary>\n::richui{id="x"}\n</details>\n::richui{id="y"}'
    expect(html(after).match(/desktop-card/g)).toHaveLength(2)
    expect(withSpokenCards(after)).toBe('<details>\n<summary>More</summary>\n(There’s a card here for Hermes Desktop.)\n</details>\n(There’s a card here for Hermes Desktop.)')
    // A page block that only mentions the tag in its prose is no fold: the drawing keeps it raw HTML, so the directive
    // stays its text and speech reads it as written.
    const page = '<div>\nThe <details> tag folds content\n::richui{id="x"}\n</div>'
    expect(html(page)).not.toContain('desktop-card')
    expect(withSpokenCards(page)).toBe(page)
    // A prose-bodied opening on the block's first line is a fold when a `</details>` closes one later in the reply: the
    // drawing decides over the whole reply, sets that tag line apart and draws the card, so speech says it too.
    const prose = '<details>Click\n::richui{id="x"}\n\n</details>'
    expect(html(prose)).toContain('desktop-card')
    expect(withSpokenCards(prose)).toBe('<details>Click\n(There’s a card here for Hermes Desktop.)\n\n</details>')
    // A `</details>` sharing its line with the directive closes the fold, so the drawing draws the card and speech says it.
    const gluedClose = '<details>Click\n::richui{id="x"} </details>'
    expect(html(gluedClose)).toContain('desktop-card')
    expect(withSpokenCards(gluedClose)).toBe('<details>Click\n(There’s a card here for Hermes Desktop.) </details>')
    // A `</details>` inside a fence closes nothing: the block stays raw HTML and the directive is its text.
    const fencedClose = '<details>Click\n::richui{id="x"}\n\n```\n</details>\n```'
    expect(html(fencedClose)).not.toContain('desktop-card')
    expect(withSpokenCards(fencedClose)).toBe(fencedClose)
  })
})

// A GenUI id is separate from rich-ui's id. In this stage it is metadata only:
// the existing DesktopCard fallback remains the actual presentation.
describe('GenUI board recognition (no page retrieval)', () => {
  it('marks only a valid current board for later GenUI presentation', () => {
    const drawn = html('Before\n\n::blocks{id="abcdef12"}\n\nAfter')
    expect(drawn).toContain('data-genui-id="abcdef12"')
    expect(drawn).toContain('>blocks:</span>')
    expect(drawn).toContain('Before')
    expect(drawn).toContain('After')
    expect(html('::blocks{ id="01234567" }')).toContain('data-genui-id="01234567"')
  })

  it.each([
    '::blocks{id="ABCDEF12"}',
    '::blocks{id="abcdef1"}',
    '::blocks{id="abcdef123"}',
    '::blocks{id="../etc"}',
    '::blocks{id="abcdef12" id="12345678"}',
    '::blocks{id="abcdef12" version="1"}',
    '::blocks{id="abcdef12" profile="beta"}',
    '::blocks{id="abcdef12"',
    '::blocks{}',
    '::richui{id="abcdef12"}',
    'a::blocks{id="abcdef12"}',
    '`::blocks{id="abcdef12"}`',
    '```\n::blocks{id="abcdef12"}\n```',
    '> ::blocks{id="abcdef12"}',
    '| a |\n| - |\n| ::blocks{id="abcdef12"} |',
    '[::blocks{id="abcdef12"}](https://example.org)',
  ])('does not mark unsupported or example text: %s', text => {
    expect(html(text)).not.toContain('data-genui-id=')
  })
})
