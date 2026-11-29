import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vitest'

let Markdown: (props: { text: string }) => unknown
beforeAll(async () => {
  const path = '../src/renderer/src/components/Markdown'
  Markdown = ((await import(/* @vite-ignore */ path)) as { Markdown: typeof Markdown }).Markdown
})

const draw = (text: string) => renderToStaticMarkup(createElement(Markdown as never, { text }))

describe('a Markdown picture in a reply', () => {
  it('draws as a reply picture that opens larger, not a bare image at its own width', () => {
    const html = draw('Verified end-to-end just now:\n\n![A seedling](https://example.com/plant.png)')
    expect(html).toContain('class="picture-button reply-picture"')
    expect(html).toContain('<img src="https://example.com/plant.png" alt="A seedling"/>')
  })

  it('is named Image when it has no description', () => {
    expect(draw('![](https://example.com/plant.png)')).toContain('alt="Image"')
  })

  it('keeps its description as text when its address is refused', () => {
    const html = draw('![A seedling](javascript:alert(1))')
    expect(html).not.toContain('<img')
    expect(html).toContain('A seedling')
  })

  it('never draws wider than its column', () => {
    const css = readFileSync(new URL('../src/renderer/src/styles/app.css', import.meta.url), 'utf8')
    expect(css).toMatch(/\.picture-button \{[^}]*max-width: 100%;/)
    expect(css).toMatch(/\.reply-picture img \{[^}]*max-width: min\(420px, 100%\);[^}]*max-height: 360px;/)
  })
})

describe('a Markdown picture inside a link', () => {
  it('stays the link’s: no viewer button inside the anchor, the same size caps', () => {
    const html = draw('[![Build](https://example.com/badge.png)](https://example.com/build)')
    expect(html).not.toContain('<button')
    expect(html).toMatch(/<a href="https:\/\/example.com\/build"[^>]*>.*<span class="reply-picture linked-picture"><img src="https:\/\/example.com\/badge.png" alt="Build" title="Build"\/><\/span><\/a>/)
  })

  it('keeps a picture’s own title as its tooltip', () => {
    expect(draw('![A seedling](https://example.com/plant.png "Grown today")')).toContain('title="Grown today"')
  })
  it('opens larger where a chat link draws as plain words (no chat to open)', () => {
    const html = draw('[![Chat](https://example.com/c.png)](conduit://session/abc)')
    expect(html).toContain('class="picture-button reply-picture"')
    expect(html).not.toContain('linked-picture')
  })
  it('stays a chat link’s where the chat can open', async () => {
    const card = '../src/renderer/src/components/WorkLinkCard.tsx'
    const { WorkLinks } = (await import(/* @vite-ignore */ card)) as { WorkLinks: { Provider: unknown } }
    const actions = { open: () => {}, item: () => undefined, titleOf: () => undefined }
    const html = renderToStaticMarkup(
      createElement(WorkLinks.Provider as never, { value: actions }, createElement(Markdown as never, { text: '[![Chat](https://example.com/c.png)](conduit://session/abc)' }))
    )
    expect(html).toContain('class="chat-link"')
    expect(html).not.toContain('<button')
    expect(html).toContain('linked-picture')
  })
})

describe('a Markdown picture beside a link’s words (issue 3485)', () => {
  const t3 = '[![T3](https://app.t3.codes/favicon-32x32.png) Open in T3](https://app.t3.codes/threads/abc)'

  it('draws in the line as the link’s icon, followed by its words', () => {
    const html = draw(t3)
    expect(html).toMatch(
      /<a href="https:\/\/app.t3.codes\/threads\/abc"[^>]*><img class="link-icon" src="https:\/\/app.t3.codes\/favicon-32x32.png" alt="T3" title="T3"[^>]*\/> Open in T3<\/a>/
    )
    expect(html).not.toContain('linked-picture')
    expect(html).not.toContain('<button')
  })

  it('takes the place of the site’s own icon', () => {
    expect(draw(t3)).not.toContain('link-favicon')
  })

  it('is the text’s height, its shape kept', () => {
    const css = readFileSync(new URL('../src/renderer/src/styles/app.css', import.meta.url), 'utf8')
    expect(css).toMatch(/\.link-icon \{[^}]*width: 1\.25em;[^}]*height: 1\.25em;[^}]*object-fit: contain;/)
  })

  it('is an icon in a chat link too', async () => {
    const card = '../src/renderer/src/components/WorkLinkCard.tsx'
    const { WorkLinks } = (await import(/* @vite-ignore */ card)) as { WorkLinks: { Provider: unknown } }
    const actions = { open: () => {}, item: () => undefined, titleOf: () => undefined }
    const html = renderToStaticMarkup(
      createElement(WorkLinks.Provider as never, { value: actions }, createElement(Markdown as never, { text: '[![W](https://example.com/w.png) Open W3](conduit://session/abc)' }))
    )
    expect(html).toContain('class="chat-link"')
    expect(html).toContain('class="link-icon"')
  })
})
