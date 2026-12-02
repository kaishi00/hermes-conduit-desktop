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
  const run = (script: string): Promise<number> => Promise.resolve().then(() => (0, eval)(script) as number)
  const held = (): [HTMLElement, string][] => ((window as unknown as Record<string, unknown>).__conduitLookHeld ?? []) as [HTMLElement, string][]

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
    expect(held().some(([el, prop]) => el === card && prop === '-webkit-text-fill-color')).toBe(true)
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

  it('takes a code field by its name', async () => {
    document.body.innerHTML = '<input id="otp" name="otp" value="123456"><input id="q" name="search" value="mugs">'
    expect(await run(HIDE_SECRETS)).toBe(2)
    expect((document.getElementById('otp') as HTMLElement).style.getPropertyValue('color')).toBe('transparent')
    expect((document.getElementById('q') as HTMLElement).style.getPropertyValue('color')).toBe('')
    expect(await run(SHOW_SECRETS)).toBe(2)
  })

  it('takes the usual names a code field goes by, and not a field the code is sent to', async () => {
    document.body.innerHTML = ['passcode', 'sms_code', 'email-code', 'login_code', 'authentication_code', 'email_verification_code', 'email_otp', 'verify_code', 'confirmation-code', 'recovery_codes', 'backup_code', 'otp-email', 'mfa-phone']
      .map(name => `<input id="${name}" name="${name}" value="x1">`).join('')
    expect(await run(HIDE_SECRETS)).toBe(22)
    const hidden = (id: string) => (document.getElementById(id) as HTMLElement).style.getPropertyValue('color') === 'transparent'
    expect(['passcode', 'sms_code', 'email-code', 'login_code', 'authentication_code', 'email_verification_code', 'email_otp', 'verify_code', 'confirmation-code', 'recovery_codes', 'backup_code'].every(hidden)).toBe(true)
    expect(hidden('otp-email') || hidden('mfa-phone')).toBe(false)
    expect(await run(SHOW_SECRETS)).toBe(22)
  })

  it('shows nothing back when nothing was hidden', async () => {
    document.body.innerHTML = '<p>Hello</p>'
    expect(await run(HIDE_SECRETS)).toBe(0)
    expect(await run(SHOW_SECRETS)).toBe(0)
  })

  // Last: the page's own property can't be taken away again.
  it('hides nothing when it cannot keep its list to put things back', async () => {
    document.body.innerHTML = '<input id="otp" name="otp" value="123456">'
    Object.defineProperty(window, '__conduitLookHeld', { value: [], configurable: false })
    await expect(run(HIDE_SECRETS)).rejects.toBeTruthy()
    expect((document.getElementById('otp') as HTMLElement).style.getPropertyValue('color')).toBe('')
  })
})
