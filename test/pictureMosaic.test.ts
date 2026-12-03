// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, describe, expect, it } from 'vitest'

// Paths the node typecheck doesn't follow: the renderer's, checked by tsconfig.web.json.
const picture = '../src/renderer/src/components/Picture.tsx'
const media = '../src/renderer/src/state/media.ts'
const markdown = '../src/renderer/src/components/Markdown.tsx'

type Source = { key: string; name: string; kept: () => string | null | undefined }
type PictureModule = {
  PictureViewerHost: (p: { children: unknown }) => null
  PictureMosaic: (p: { pictures: Source[] }) => null
  pictureFrom: (src: string, name: string) => Source
}

beforeEach(() => {
  Object.assign(window, { conduit: new Proxy({ platform: 'linux' } as Record<string, unknown>, { get: (t, k: string) => (k in t ? t[k] : () => () => {}) }) })
  document.body.innerHTML = ''
})

const pictures = (count: number, from: PictureModule['pictureFrom']) =>
  Array.from({ length: count }, (_, i) => from(`data:image/png;base64,${btoa(String(i))}`, `screen-0${i + 1}.png`))

async function mount(count: number) {
  const module = (await import(/* @vite-ignore */ picture)) as PictureModule
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  act(() => root.render(createElement(module.PictureViewerHost, null, createElement(module.PictureMosaic, { pictures: pictures(count, module.pictureFrom) }))))
  const key = (key: string) => act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })))
  return {
    host,
    tiles: () => [...host.querySelectorAll<HTMLButtonElement>('.picture-tile')],
    shown: () => host.querySelector('.picture-viewer-stage img')?.getAttribute('alt'),
    caption: () => host.querySelector('.picture-viewer-caption')?.textContent,
    grid: () => host.querySelector('.picture-grid'),
    key,
    unmount: () => act(() => root.unmount())
  }
}

describe("a message's pictures as a mosaic", () => {
  it('draws two, three and four as that many tiles in one group', async () => {
    for (const count of [2, 3, 4]) {
      const view = await mount(count)
      const mosaic = view.host.querySelector('.picture-mosaic')!
      expect(mosaic.getAttribute('data-count')).toBe(String(count))
      expect(mosaic.getAttribute('role')).toBe('group')
      expect(mosaic.getAttribute('aria-label')).toBe(`${count} pictures`)
      expect(view.tiles()).toHaveLength(count)
      expect(view.host.querySelector('.picture-tile-more')).toBeNull()
      view.unmount()
    }
  })

  it('past four shows 2 x 2, the fourth saying +N for itself and the rest, which opens the grid', async () => {
    const view = await mount(7)
    expect(view.tiles()).toHaveLength(4)
    expect(view.host.querySelector('.picture-tile-more')?.textContent).toBe('+4')
    expect(view.tiles()[3]!.getAttribute('aria-label')).toBe('screen-04.png, 4 more pictures')
    act(() => view.tiles()[3]!.click())
    expect(view.grid()?.getAttribute('aria-label')).toBe('7 pictures')
    expect(view.host.querySelectorAll('.picture-grid-tile')).toHaveLength(7)
    expect(view.host.querySelector('.picture-viewer')).toBeNull()
    // A picture in the grid opens the viewer there.
    act(() => view.host.querySelectorAll<HTMLButtonElement>('.picture-grid-tile')[5]!.click())
    expect(view.grid()).toBeNull()
    expect(view.shown()).toBe('screen-06.png')
    expect(view.caption()).toBe('screen-06.png · 6 of 7')
    view.unmount()
  })

  it('opens the viewer at a tile, paged with the arrows, the keys and the strip', async () => {
    const view = await mount(3)
    act(() => view.tiles()[1]!.click())
    expect(view.caption()).toBe('screen-02.png · 2 of 3')
    expect(view.host.querySelectorAll('.picture-thumb')).toHaveLength(3)
    expect(view.host.querySelector('.picture-thumb.current')?.getAttribute('aria-label')).toBe('screen-02.png')
    view.key('ArrowRight')
    expect(view.shown()).toBe('screen-03.png')
    // The last picture goes no further.
    view.key('ArrowRight')
    expect(view.shown()).toBe('screen-03.png')
    expect(view.host.querySelector<HTMLButtonElement>('.picture-viewer-step.next')!.disabled).toBe(true)
    act(() => view.host.querySelector<HTMLButtonElement>('.picture-viewer-step.previous')!.click())
    expect(view.shown()).toBe('screen-02.png')
    act(() => view.host.querySelectorAll<HTMLButtonElement>('.picture-thumb')[0]!.click())
    expect(view.shown()).toBe('screen-01.png')
    expect(view.host.querySelector('.picture-viewer')).not.toBeNull()
    view.key('ArrowLeft')
    expect(view.shown()).toBe('screen-01.png')
    view.key('Escape')
    expect(view.host.querySelector('.picture-viewer')).toBeNull()
    view.unmount()
  })

  it("opens the grid from the viewer's All; Esc closes the grid, then the viewer", async () => {
    const view = await mount(5)
    act(() => view.tiles()[2]!.click())
    const all = view.host.querySelector<HTMLButtonElement>('.picture-viewer-all')!
    expect(all.textContent).toBe('All 5')
    act(() => all.click())
    expect(view.host.querySelectorAll('.picture-grid-tile')).toHaveLength(5)
    expect(view.host.querySelector('.picture-grid-tile.current')?.getAttribute('aria-label')).toBe('screen-03.png')
    // The arrows don't page the picture under the grid.
    view.key('ArrowRight')
    expect(view.shown()).toBe('screen-03.png')
    view.key('Escape')
    expect(view.grid()).toBeNull()
    expect(view.shown()).toBe('screen-03.png')
    view.key('Escape')
    expect(view.host.querySelector('.picture-viewer')).toBeNull()
    view.unmount()
  })
})

describe('pictures joined into one group', () => {
  it("joins a reply's MEDIA: pictures one after another, never across words or a file", async () => {
    const { joinReplyPictures, splitReply } = (await import(/* @vite-ignore */ media)) as {
      splitReply: (text: string) => unknown[]
      joinReplyPictures: (blocks: unknown[]) => { kind: string; paths?: { path: string; name: string }[] }[]
    }
    const parts = joinReplyPictures(
      splitReply('Both renders:\nMEDIA:/tmp/a.png\nMEDIA:/tmp/b.png\nAnd the log:\nMEDIA:/tmp/run.log\nMEDIA:/tmp/c.png')
    )
    expect(parts.map(p => p.kind)).toEqual(['markdown', 'pictures', 'markdown', 'media', 'media'])
    expect(parts[1]!.paths).toEqual([
      { path: '/tmp/a.png', name: 'a.png' },
      { path: '/tmp/b.png', name: 'b.png' }
    ])
  })

  it('takes a Markdown paragraph of pictures alone, two or more, and nothing else', async () => {
    const { paragraphPictures } = (await import(/* @vite-ignore */ markdown)) as {
      paragraphPictures: (node: unknown) => { src: string; name: string }[] | null
    }
    const img = (src: string, alt?: string) => ({ type: 'element', tagName: 'img', properties: { src, alt } })
    const br = { type: 'element', tagName: 'br' }
    const space = { type: 'text', value: '\n' }
    expect(paragraphPictures({ children: [img('https://a/1.png', 'one'), br, space, img('https://a/2.png')] })).toEqual([
      { src: 'https://a/1.png', name: 'one' },
      { src: 'https://a/2.png', name: 'Image' }
    ])
    expect(paragraphPictures({ children: [img('https://a/1.png')] })).toBeNull()
    expect(paragraphPictures({ children: [img('https://a/1.png'), { type: 'text', value: ' and ' }, img('https://a/2.png')] })).toBeNull()
    expect(paragraphPictures({ children: [img('https://a/1.png'), img('javascript:alert(1)')] })).toBeNull()
  })
})
