// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vitest'
import { SVG_MAX_BYTES, svgPicture, svgPictureUrl } from '../src/renderer/src/state/svgReply'

const good = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="red"/></svg>'
let Markdown: (props: { text: string }) => unknown
beforeAll(async () => {
  const path = '../src/renderer/src/components/Markdown'
  Markdown = ((await import(/* @vite-ignore */ path)) as { Markdown: typeof Markdown }).Markdown
})

const draw = (text: string) => renderToStaticMarkup(createElement(Markdown as never, { text }))
const fence = (svg: string, lang = 'svg') => '```' + lang + '\n' + svg + '\n```'
const decode = (url: string) => decodeURIComponent(url.slice(url.indexOf(',') + 1))

describe('a fenced svg block in a reply (issue 1169)', () => {
  it('draws as a picture from a data address, with Show Source and no live svg in the page', () => {
    const html = draw(fence(good))
    expect(html).toContain('<img src="data:image/svg+xml;charset=utf-8,')
    expect(html).toContain('Show Source')
    expect(html).not.toContain('<svg')
    expect(html).not.toContain('<rect')
    expect(html).not.toContain('<pre')
  })

  it('adds the svg namespace a picture needs when the reply left it out', () => {
    const url = svgPictureUrl('<svg viewBox="0 0 1 1"><circle r="1"/></svg>')
    expect(decode(url!)).toContain('xmlns="http://www.w3.org/2000/svg"')
  })

  it('keeps other languages, and mermaid, as code', () => {
    expect(draw(fence(good, 'xml'))).not.toContain('<img')
    const html = draw(fence('graph TD; A-->B', 'mermaid'))
    expect(html).toContain('<pre')
    expect(html).not.toContain('<img')
  })

  it('keeps an open block, an oversized one and a non-svg one as code', () => {
    expect(draw('```svg\n<svg xmlns="http://www.w3.org/2000/svg"><rect/>\n')).not.toContain('<img')
    const big = good.replace('<rect', `<!--${'x'.repeat(SVG_MAX_BYTES)}--><rect`)
    expect(svgPictureUrl(big)).toBeNull()
    expect(draw(fence('<div>hello</div>'))).not.toContain('<img')
  })

  // The <img> is the boundary, so a hostile SVG is not filtered: it is only ever emitted as an
  // <img> with a data address, and never as live markup in the page.
  // (A DOCTYPE with an internal subset is not here: happy-dom's XML parser refuses one that Chromium's accepts, a round-2 probe in Electron covers it.)
  const hostile: Record<string, string> = {
    'a script tag': '<svg NS><script>alert(1)</script></svg>',
    'an onload attribute': '<svg NS onload="alert(1)"><rect/></svg>',
    'an onclick on a child': '<svg NS><rect onclick = "alert(1)"/></svg>',
    'a javascript: link': '<svg NS><a href="javascript:alert(1)"><rect/></a></svg>',
    'an entity-hidden javascript: link': '<svg NS><a xlink:href="&#106;avascript:alert(1)"><rect/></a></svg>',
    'a foreignObject holding HTML': '<svg NS><foreignObject><iframe src="https://example.com"></iframe><img src="x" onerror="alert(1)"/></foreignObject></svg>',
    'a prefixed script': '<svg NS xmlns:s="http://www.w3.org/2000/svg"><s:script>alert(1)</s:script></svg>',
    'a prefixed foreignObject with an iframe': '<svg NS xmlns:h="http://www.w3.org/1999/xhtml"><foreignObject><h:iframe src="http://example.com"/></foreignObject></svg>',
    'an external image': '<svg NS><image href="https://example.com/track.png"/></svg>',
    'an external xlink:href image': '<svg NS><image xlink:href="http://example.com/track.png"/></svg>',
    'a CSS url()': '<svg NS><rect style="fill:url(https://example.com/a.png)"/></svg>',
    'an entity-hidden CSS url()': '<svg NS><rect style="background:u&#114;l(http://example.com/a.png)"/></svg>',
    'an image-set': '<svg NS><rect style="background:image-set(\'http://example.com/a.png\' 1x)"/></svg>',
    'a CSS @import': '<svg NS><style>@import "https://example.com/a.css";</style></svg>',
    'an animate that sets href': '<svg NS><a><animate attributeName="href" values="javascript:alert(1)"/></a></svg>',
    'an xml-stylesheet': '<?xml version="1.0"?><?xml-stylesheet href="http://example.com/a.css"?><svg NS><rect/></svg>',
    'an html data link': '<svg NS><a href="data:text/html,%3Cscript%3Ealert(1)%3C/script%3E"/></svg>'
  }
  for (const [name, raw] of Object.entries(hostile)) {
    it(`draws ${name} only as an image, never as markup in the page`, () => {
      const svg = raw.replace('NS', 'xmlns="http://www.w3.org/2000/svg"')
      const html = draw(fence(svg))
      expect(html).toMatch(/<img src="data:image\/svg\+xml;charset=utf-8,[^"]*"/)
      expect(html).not.toContain('<pre')
      const page = html.replace(/<svg class="ico".*?<\/svg>/s, '').replace(/<img [^>]*>/g, '')
      expect(page).not.toMatch(/<(script|foreignObject|iframe|svg|image|use|style|a)\b/i)
      expect(page).not.toMatch(/\son[a-z]+=/i)
    })
  }

  it('draws ordinary diagrams the old pattern list refused', () => {
    const wrap = (inner: string) => `<svg xmlns="http://www.w3.org/2000/svg">${inner}</svg>`
    const ordinary = [
      wrap('<text>JavaScript: the language</text>'),
      wrap('<text>set online = true</text>'),
      wrap('<text>curl (7) failed</text>'),
      wrap('<text>the @import rule</text>'),
      wrap('<a href="https://example.com"><text>docs</text></a>'),
      wrap('<image href="data:image/png;base64,iVBORw0KGgo="/>'),
      wrap('<rect style="fill:url(&quot;#g&quot;)"/>'),
      `<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">${wrap('<rect/>')}`,
      `<?xml version="1.0" encoding="UTF-8"?>\n<!-- made by a tool -->\n${wrap('<rect/>')}\n<!-- end -->`
    ]
    for (const svg of ordinary) {
      expect(svgPictureUrl(svg), svg).not.toBeNull()
      expect(draw(fence(svg)), svg).toContain('<img src="data:image/svg+xml')
    }
  })

  it('reads only the root tag for the namespace, and keeps one that is there', () => {
    const nested = svgPictureUrl('<svg viewBox="0 0 1 1"><svg xmlns="http://www.w3.org/2000/svg"/></svg>')
    expect(decode(nested!).startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox')).toBe(true)
    const gt = decode(svgPictureUrl('<svg title="a > b" xmlns="http://www.w3.org/2000/svg"><rect/></svg>')!)
    expect(gt.match(/xmlns=/g)).toHaveLength(1)
    const quoted = decode(svgPictureUrl('<svg title=" xmlns=x"><rect/></svg>')!)
    expect(quoted.startsWith('<svg xmlns="http://www.w3.org/2000/svg" title')).toBe(true)
  })

  it('gives a diagram that leaves its colour to the page the theme’s text colour (issue 1240)', () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="currentColor"/></svg>'
    const picture = decode(svgPictureUrl(svg)!)
    // Inside the root element, before its children: the picture is an <img>, where the page's
    // colour never arrives, so the scheme is read inside the image itself.
    expect(picture).toContain('><style>:where(:root:not([color])){color:#111318}')
    expect(picture).toContain('@media (prefers-color-scheme: dark){:where(:root:not([color])){color:#ffffff}}')
    expect(picture.indexOf('<style>')).toBeLessThan(picture.indexOf('<rect'))
    // Drawn through the reply too, not only through svgPicture.
    expect(decode(draw(fence(svg)).match(/src="data:image\/svg\+xml;charset=utf-8,([^"]*)"/)![1].replace(/&amp;/g, '&'))).toContain('color:#ffffff')
  })

  it('leaves a colour the diagram sets itself alone', () => {
    const own = '<svg xmlns="http://www.w3.org/2000/svg" color="#ff0000"><g fill="currentColor"><rect/></g></svg>'
    const picture = decode(svgPictureUrl(own)!)
    expect(picture).toContain('color="#ff0000"')
    // The theme rule is guarded by :not([color]), so an SVG with its own colour is not given ours.
    expect(picture).toContain(':where(:root:not([color]))')
    const styled = '<svg xmlns="http://www.w3.org/2000/svg"><style>svg { color: #00ff00 }</style><rect fill="currentColor"/></svg>'
    expect(svgPictureUrl(styled)).not.toBeNull()
    expect(decode(svgPictureUrl(styled)!)).toContain('<style>svg { color: #00ff00 }</style>')
  })

  it('still reads the title, and keeps one complete root, with the theme style in place', () => {
    const titled = '<svg xmlns="http://www.w3.org/2000/svg"><title>Sales by month</title><rect fill="currentColor"/></svg>'
    expect(svgPicture(titled)?.title).toBe('Sales by month')
    const prefixed = decode(svgPictureUrl('<?xml version="1.0"?><!-- made by a tool --><svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>')!)
    expect(prefixed.startsWith('<?xml')).toBe(true)
    expect((prefixed.match(/<style>/g) ?? []).length).toBe(1)
    expect(prefixed.endsWith('</svg>')).toBe(true)
  })

  it('keeps the theme’s text colours as theme.css declares them', () => {
    // The picture cannot read a CSS variable: its colour is written into the image, so the two
    // values are copied. Reading the sheet here makes a theme edit break this test instead of
    // letting every fenced svg drift from the rest of the text.
    const css = readFileSync(join(__dirname, '../src/renderer/src/styles/theme.css'), 'utf8')
    const dark = css.slice(css.indexOf(':root {'), css.indexOf('@media (prefers-color-scheme: light)'))
    const light = css.slice(css.indexOf('@media (prefers-color-scheme: light)'))
    expect(dark).toContain('--text: #ffffff;')
    expect(light).toContain('--text: #111318;')
    // And the picture uses exactly those, in its two scheme branches.
    const picture = decode(svgPictureUrl('<svg xmlns="http://www.w3.org/2000/svg"><rect fill="currentColor"/></svg>')!)
    expect(picture).toContain('{color:#111318}')
    expect(picture).toContain('(prefers-color-scheme: dark){:where(:root:not([color])){color:#ffffff}}')
  })

  it('stays fast on crafted input that made the old namespace test quadratic', () => {
    const tail = '></svg>'
    const nest = '<svg ' + '<svg'.repeat(Math.floor((SVG_MAX_BYTES - 20) / 4)) + tail
    const near = '<svg ' + ' xmlns '.repeat(Math.floor((SVG_MAX_BYTES - 20) / 8)) + tail
    for (const crafted of [nest, near]) {
      const start = performance.now()
      const url = svgPictureUrl(crafted)
      expect(performance.now() - start).toBeLessThan(200)
      // Not well-formed XML (a browser would not draw it either): stays code.
      expect(url).toBeNull()
    }
    expect(svgPictureUrl('<svg ' + 'a="1" '.repeat(1000) + '></svg')).toBeNull()
  })

  it('keeps a block with a lone surrogate as code instead of throwing', () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><text>\uD83D</text></svg>'
    expect(svgPictureUrl(svg)).toBeNull()
    const html = draw(fence(svg))
    expect(html).toContain('<pre')
    expect(html).not.toContain('<img')
    expect(svgPictureUrl('<svg xmlns="http://www.w3.org/2000/svg"><text>\uD83D\uDE00</text></svg>')).not.toBeNull()
  })

  it('counts bytes, not characters, against the size cap', () => {
    const cjk = `<svg xmlns="http://www.w3.org/2000/svg"><text>${'字'.repeat(SVG_MAX_BYTES / 2)}</text></svg>`
    expect(cjk.length).toBeLessThan(SVG_MAX_BYTES)
    expect(svgPictureUrl(cjk)).toBeNull()
  })
})
