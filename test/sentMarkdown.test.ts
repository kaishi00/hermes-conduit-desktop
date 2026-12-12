import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vitest'

let Markdown: (props: { text: string; sent?: boolean }) => unknown
beforeAll(async () => {
  const path = '../src/renderer/src/components/Markdown'
  Markdown = ((await import(/* @vite-ignore */ path)) as { Markdown: typeof Markdown }).Markdown
})

const draw = (text: string, sent: boolean) => renderToStaticMarkup(createElement(Markdown as never, { text, sent }))

describe("an Inbox feed report's body (Markdown sent)", () => {
  it('never fetches a picture: its alt text links to it instead', () => {
    const html = draw('Backup done\n\n![Disk usage](https://example.com/pixel.png)', true)
    expect(html).not.toContain('<img')
    expect(html).toContain('<a href="https://example.com/pixel.png" target="_blank" rel="noreferrer">Disk usage</a>')
    // A reply still draws its picture.
    expect(draw('![Disk usage](https://example.com/pixel.png)', false)).toContain('<img')
  })

  it('fetches nothing for a paragraph of pictures or a link either', () => {
    const html = draw('![a](https://sender.example/px1.png)\n![b](https://sender.example/px2.png)\n\n[site](https://sender.example/page)', true)
    expect(html).not.toContain('<img')
    expect(html).not.toContain('favicon')
    expect(html).toContain('<a href="https://sender.example/page" target="_blank" rel="noreferrer">site</a>')
  })

  it('keeps a picture that is not on the web as its alt text alone', () => {
    const html = draw('![Graph](file:///etc/passwd)', true)
    expect(html).not.toContain('<img')
    expect(html).not.toContain('<a')
    expect(html).toContain('Graph')
  })

  it('draws no directive card: the directive stays the text the sender wrote', () => {
    const html = draw('::page{id="x"}', true)
    expect(html).not.toContain('desktop-card')
    expect(html).toContain('::page')
  })
})
