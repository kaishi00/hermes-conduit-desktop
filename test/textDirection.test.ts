import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vitest'

// The component through a path tsc doesn't follow, as markdownTildes': the tests' tsconfig has no JSX.
let Markdown: (props: { text: string }) => unknown
beforeAll(async () => {
  const path = '../src/renderer/src/components/Markdown'
  Markdown = ((await import(/* @vite-ignore */ path)) as { Markdown: typeof Markdown }).Markdown
})

const draw = (text: string) => renderToStaticMarkup(createElement(Markdown as never, { text }))

// Desktop #943: a Hebrew line with English words reads right to left, as on the phone.
describe('each block reads its own direction', () => {
  it('lets a paragraph, a heading, a list item and a quote pick their direction', () => {
    const html = draw('# כותרת\n\nאחד two שלוש\n\n- פריט one\n\n> ציטוט')
    expect(html).toContain('<h1 dir="auto">')
    expect(html).toContain('<p dir="auto">אחד two שלוש</p>')
    expect(html).toContain('<li dir="auto">')
    expect(html).toContain('<blockquote dir="auto">')
  })

  it('marks table cells, and leaves code to read left to right', () => {
    const html = draw('| a | ב |\n| - | - |\n| 1 | 2 |\n\n```\nשלום code\n```')
    expect(html).toContain('<th dir="auto">')
    expect(html).toContain('<td dir="auto">')
    expect(html).not.toMatch(/<(pre|code)[^>]*dir=/)
  })

  it('marks a fold\'s summary', () => {
    const html = draw('<details>\n<summary>סיכום summary</summary>\n\nגוף\n\n</details>')
    expect(html).toContain('<summary dir="auto">')
  })
})
