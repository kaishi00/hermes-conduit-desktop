import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vitest'
import { inlineMath, withMathMarked } from '../src/renderer/src/state/replyMath'
import { markdownBlocks } from '../src/renderer/src/state/markdownBlocks'

// The component through a path tsc doesn't follow, as htmlInReplies' tests: the tests' tsconfig has no JSX.
let Markdown: (props: { text: string }) => unknown
beforeAll(async () => {
  const path = '../src/renderer/src/components/Markdown'
  Markdown = ((await import(/* @vite-ignore */ path)) as { Markdown: typeof Markdown }).Markdown
})

// Each block's dir="auto" (textDirection, desktop #943) has its own test; these read the rest.
const draw = (text: string) => renderToStaticMarkup(createElement(Markdown as never, { text })).replaceAll(' dir="auto"', '')
const formulas = (html: string) => (html.match(/<span class="katex">/g) ?? []).length
const displays = (html: string) => (html.match(/<span class="katex-display">/g) ?? []).length
const latex = (text: string) => inlineMath(text).map(s => s.latex)

describe('math in replies (issue 3572)', () => {
  it('draws $…$ and \\(…\\) inline, $$…$$ and \\[…\\] as blocks', () => {
    const html = draw('Inline A: The energy is $E=mc^2$.\n\nInline B: The energy is \\(E=mc^2\\).\n\nBlock A:\n$$E=mc^2$$\n\nBlock B:\n\\[E=mc^2\\]')
    expect(formulas(html)).toBe(4)
    expect(displays(html)).toBe(2)
    expect(html).toContain('<p>Inline A: The energy is <span class="katex">')
    expect(html).toContain('<p>Inline B: The energy is <span class="katex">')
    expect(html).not.toContain('\\(')
  })

  it('draws a block written over several lines, either way', () => {
    expect(displays(draw('Sum:\n$$\n\\sum_{i=1}^n i\n$$'))).toBe(1)
    expect(displays(draw('Sum:\n\\[\n\\sum_{i=1}^n i\n\\]'))).toBe(1)
  })

  it('keeps prices, shell variables and escaped dollars as text', () => {
    expect(latex('It costs $5 and $10 today')).toEqual([])
    expect(latex('Use $HOME and $PATH here')).toEqual([])
    expect(latex('A refund of $20,000 or $30,000.')).toEqual([])
    expect(latex('Escaped \\$x\\$ stays')).toEqual([])
    expect(latex('No $ x$ spaces $x $ either')).toEqual([])
    const html = draw('It costs $5 and $10 today')
    expect(formulas(html)).toBe(0)
    expect(html).toContain('It costs $5 and $10 today')
  })

  it('reads letters, operators and a $$…$$ inside a sentence', () => {
    expect(latex('Let $a_1 * b_2$ and $x<y$ hold')).toEqual(['a_1 * b_2', 'x<y'])
    expect(inlineMath('so $$\\frac{a}{b}$$ is it')).toMatchObject([{ latex: '\\frac{a}{b}', display: true }])
    expect(latex('Across \\(a +\nb\\) a break')).toEqual(['a +\nb'])
    expect(latex('Not across \\(a\n\nb\\) a blank line')).toEqual([])
    const html = draw('Let $a_1 * b_2$ and $x<y$ hold')
    expect(formulas(html)).toBe(2)
    expect(html).not.toContain('<em>')
  })

  it('leaves code spans and fenced code as written', () => {
    expect(latex('Run `echo $x$` then $y$')).toEqual(['y'])
    const fenced = '```sh\necho $a$ \\(b\\)\n$$c$$\n```'
    expect(withMathMarked(fenced)).toBe(fenced)
    const html = draw('Run `echo $x$` and\n\n' + fenced)
    expect(formulas(html)).toBe(0)
    expect(html).toContain('echo $x$')
    expect(html).toContain('echo $a$ \\(b\\)')
  })

  it("shows a formula KaTeX can't read as its source", () => {
    const html = draw('Bad $\\frac{a$ here')
    expect(html).toContain('\\frac{a')
  })

  it("doesn't split a formula block at a blank line while streaming", () => {
    expect(markdownBlocks('Intro\n\n$$\na\n\nb\n$$\n\nAfter')).toEqual(['Intro', '$$\na\n\nb\n$$', 'After'])
    expect(markdownBlocks('Intro\n\n\\[\na\n\nb\n\\]\n\nAfter')).toEqual(['Intro', '\\[\na\n\nb\n\\]', 'After'])
  })

  it("reads the reviews' cases", () => {
    expect(latex('so $$ x+y $$ holds')).toEqual(['x+y'])
    expect(latex('so $$  $$ holds')).toEqual([])
    expect(latex('[price $x$](https://example.com/?a=$b$c)')).toEqual(['x'])
    expect(latex('[go](https://example.com/$x$)')).toEqual([])
    expect(latex('$a\\\nb$')).toEqual([])
    const long = 'x+'.repeat(400) + 'x'
    expect(latex(`so $${long}$ holds`)).toEqual([])
    expect(withMathMarked('$$$$$$')).toBe('$$$$$$')
    const indented = 'Code:\n\n    $$f(x)$$\n    \\[\n'
    expect(withMathMarked(indented)).toBe(indented)
    expect(markdownBlocks('Intro\n\n    $$\n\nAfter')).toEqual(['Intro\n\n    $$', 'After'])
  })

  it('reads a block carrying its first and last lines on its delimiters', () => {
    const text = 'Then:\n$$\\begin{aligned}\na &= b\n\\end{aligned}$$\nAfter'
    expect(withMathMarked(text)).toBe('Then:\n$$\n\\begin{aligned}\na &= b\n\\end{aligned}\n$$\nAfter')
    const html = draw(text)
    expect(displays(html)).toBe(1)
    expect(html).toContain('<p>After</p>')
    expect(withMathMarked('$$5 is the price\nfor two\n\nAfter')).not.toContain('$$\n5')
    const far = '$$a\n' + 'b\n'.repeat(250) + 'c$$'
    expect(withMathMarked(far).startsWith('$$\na')).toBe(false)
    expect(markdownBlocks('Intro\n\n$$\\begin{aligned}\na &= b\n\\end{aligned}$$\n\nAfter')).toEqual(['Intro', '$$\\begin{aligned}\na &= b\n\\end{aligned}$$', 'After'])
    expect(markdownBlocks('Intro\n\n$$\\begin{aligned}\na\n\nb\\end{aligned}$$\n\nAfter')).toEqual(['Intro', '$$\\begin{aligned}\na', 'b\\end{aligned}$$', 'After'])
  })

  it("reads the follow-up reviews' cases", () => {
    expect(latex('[docs][1] at $x$\n\n[1]: https://example.com/$draft$')).toEqual(['x'])
    expect(latex('see <https://example.com/$x$> and $y$')).toEqual(['y'])
    expect(latex('see https://example.com/?q=$filter$ now')).toEqual([])
    // A bare address ends at a `)` it didn't open, and keeps one it did (issue 3612).
    expect(latex('see (https://example.com/)$x$ end')).toEqual(['x'])
    // A formula wrapping the address closes after the ) the address left out.
    expect(latex('$5 (https://example.com/buy)$ today')).toEqual(['5 (https://example.com/buy)'])
    expect(latex('see https://example.com/a_(b)$x$ end')).toEqual([])
    expect(withMathMarked('$$$\nx$$')).toBe('$$$\nx$$')
    expect(withMathMarked('Code:\n\n    - $x$\n')).toBe('Code:\n\n    - $x$\n')
    expect(withMathMarked('1. Item\n\n    - $x$')).toBe('1. Item\n\n    - $$x$$')
  })

  it('looks for the close of a \\( only as far as a formula may run', () => {
    expect(latex('\\(a '.repeat(20000))).toEqual([])
    expect(latex('\\(' + ' '.repeat(1300) + 'x\\)')).toEqual([])
    expect(latex('so \\( x \\) holds')).toEqual(['x'])
  })

  it("reads #894's review cases", () => {
    expect(latex('Note[^1].\n\n[^1]: The energy is $E=mc^2$.')).toEqual(['E=mc^2'])
    expect(latex('so $$\\text{docs: https://example.com/a}$$ holds')).toEqual(['\\text{docs: https://example.com/a}'])
    expect(latex('see https://example.com/?a=$b$c now')).toEqual([])
    expect(latex('only $5 at https://example.com/buy$ today')).toEqual([])
    expect(latex('https://a.com/x$$y$$')).toEqual(['y'])
    expect(withMathMarked('- item\n## Head\n\n    $x$')).toBe('- item\n## Head\n\n    $x$')
    expect(withMathMarked('1. Item\n\n$$x$$\n\n    $y$')).toBe('1. Item\n\n$$\nx\n$$\n\n    $y$')
  })

  it("reads the link-address edge cases as the phone does (issue 3591)", () => {
    expect(latex('see $[docs](https://example.com)$ here')).toEqual([])
    expect(latex('so $a$ and [docs](https://example.com)')).toEqual(['a'])
    expect(latex('see $[docs](/help)$ here')).toEqual([])
    expect(latex('Let $\\text{](x)}$ hold')).toEqual(['\\text{](x)}'])
    expect(latex('# Heading\n[id]: /target/$x$')).toEqual([])
    expect(latex('The values:\n[Speed]: $v = d/t$')).toEqual(['v = d/t'])
    expect(latex('[1]: https://example.com/a\n[2]: https://example.com/$b$')).toEqual([])
    expect(latex('so \\(\\text{https://example.com}\\) holds')).toEqual(['\\text{https://example.com}'])
    // A single dollar may be part of an address, so one touching it stays as written; $$…$$ doesn't.
    expect(latex('so $\\text{https://example.com}$ holds')).toEqual([])
    expect(latex('so $$\\text{https://example.com}$$ holds')).toEqual(['\\text{https://example.com}'])
  })

  it("reads #923's review cases", () => {
    // A label with brackets one level deep, or an escaped one, is still a whole link.
    expect(latex('see $[the [main] branch](https://example.com)$ here')).toEqual([])
    expect(latex('see $[a\\]b](https://example.com)$ here')).toEqual([])
    // A refused pair's close opens nothing.
    expect(latex('so $$[docs](/help)$$ and $$x$$ holds')).toEqual(['x'])
    // Even when a formula in the label stops the scan before it.
    expect(latex('so $$[a $y$ b](/help)$$ and $$z$$ holds')).toEqual(['y', 'z'])
    // A dollar after the link that couldn't have closed the pair is left to open its own.
    expect(latex('so $[a $y$ b](/help)$$x$$ holds')).toEqual(['y', 'x'])
    // A definition after a thematic break is taken out of the text.
    expect(latex('Intro\n\n---\n[id]: /target/$x$')).toEqual([])
  })

  it('carries a refused pair’s close scan through the link, and spends the first close it would accept (issue 3624)', () => {
    // Text before the link.
    expect(latex('so $$x [a $y$ b](/help)$$ and $$z$$ holds')).toEqual(['y', 'z'])
    expect(latex('so $x [a $y$ b](/help)$ and $z$ holds')).toEqual(['y', 'z'])
    // Spaces before the link (issue 3612).
    expect(latex('so $$ [a $y$ b](/help)$$ and $$z$$ holds')).toEqual(['y', 'z'])
    // A space before the close: the pair's, so z's dollars stay text.
    expect(latex('$$[a $y$ b](/help) $$z$$')).toEqual(['y'])
    // A dollar in the link's address would have closed the pair, so the one after the link opens (x).
    expect(latex('$[a $y$ b](/x$?q)$(x)$')).toEqual(['y', '(x)'])
    // The phone's InlineMathTests give the same (kaishi00/hermes-conduit#3624).
    expect(latex('so $$[a $y$ b](/help) $$z$$ holds')).toEqual(['y'])
    expect(latex('so $[a $y$ b](/x$?q)$(x)$ end')).toEqual(['y', '(x)'])
    // A close on the next line, or one run into a word, is no pair's (the scan's own rules).
    expect(latex('so $[a](/help "t\nx")$x$ holds')).toEqual(['x'])
    expect(latex('so $[a](/help)$x$ holds')).toEqual(['x'])
  })
})
