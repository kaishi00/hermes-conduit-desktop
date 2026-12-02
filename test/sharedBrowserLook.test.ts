// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PICTURE_MAX_BYTES, PICTURE_WIDTH, pictureOf, type PagePicture } from '../src/main/sharedBrowserBot'
import { HIDE_SECRETS, SHOW_SECRETS } from '../src/main/sharedBrowserHands'

describe('the picture of the page a look takes', () => {
  const image = (width: number, bytes: number, empty = false): PagePicture => ({
    isEmpty: () => empty,
    getSize: () => ({ width, height: 800 }),
    resize: ({ width: w }) => image(w, bytes),
    toJPEG: () => Buffer.alloc(bytes, 1)
  })

  it('is a JPEG data URL, made narrower when the page is wide', () => {
    const resize = vi.fn((o: { width: number }) => image(o.width, 10))
    const wide = { ...image(2560, 10), resize }
    expect(pictureOf(wide)?.startsWith('data:image/jpeg;base64,')).toBe(true)
    expect(resize).toHaveBeenCalledWith({ width: PICTURE_WIDTH, quality: 'good' })
  })

  it('keeps a narrow page as it is', () => {
    const resize = vi.fn((o: { width: number }) => image(o.width, 10))
    expect(pictureOf({ ...image(900, 10), resize })).not.toBeNull()
    expect(resize).not.toHaveBeenCalled()
  })

  it("isn't sent when nothing is drawn or it's too large", () => {
    expect(pictureOf(image(800, 10, true))).toBeNull()
    expect(pictureOf(image(800, PICTURE_MAX_BYTES + 1))).toBeNull()
  })
})

describe('what a look keeps out of the picture', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })
  // eslint-disable-next-line no-eval
  const run = (script: string): Promise<number> => Promise.resolve((0, eval)(script) as number)

  it('draws a filled card number or code clear and hides a payment frame, then puts them back', async () => {
    document.body.innerHTML = `
      <input id="card" autocomplete="cc-number" value="4242424242424242">
      <input id="code" autocomplete="one-time-code" value="123456">
      <input id="empty" autocomplete="cc-csc">
      <input id="name" value="Eric">
      <iframe id="pay" src="https://js.stripe.com/v3/elements"></iframe>
      <iframe id="video" src="https://www.youtube.com/embed/x"></iframe>`
    const card = document.getElementById('card') as HTMLInputElement
    card.style.setProperty('color', 'red')
    expect(await run(HIDE_SECRETS)).toBe(5)
    expect(card.style.getPropertyValue('color')).toBe('transparent')
    expect((document.getElementById('code') as HTMLElement).style.getPropertyValue('color')).toBe('transparent')
    expect((document.getElementById('empty') as HTMLElement).style.getPropertyValue('color')).toBe('')
    expect((document.getElementById('name') as HTMLElement).style.getPropertyValue('color')).toBe('')
    expect((document.getElementById('pay') as HTMLElement).style.visibility).toBe('hidden')
    expect((document.getElementById('video') as HTMLElement).style.visibility).toBe('')
    expect(await run(SHOW_SECRETS)).toBe(5)
    expect(card.style.getPropertyValue('color')).toBe('red')
    expect((document.getElementById('code') as HTMLElement).style.getPropertyValue('color')).toBe('')
    expect((document.getElementById('pay') as HTMLElement).style.visibility).toBe('')
  })

  it('shows nothing back when nothing was hidden', async () => {
    document.body.innerHTML = '<p>Hello</p>'
    expect(await run(HIDE_SECRETS)).toBe(0)
    expect(await run(SHOW_SECRETS)).toBe(0)
  })
})
