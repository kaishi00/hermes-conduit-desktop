// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PASSKEY_WAIT_MS, PASSKEY_WAITING_EVENT, passkeysCantOpen, passkeysEnd } from '../src/preload/passkeyPage'

type Options = { publicKey?: unknown; password?: boolean; mediation?: string; signal?: AbortSignal }

/** A page's navigator.credentials whose passkey requests never settle, as on a Mac in Electron (desktop#1143). */
function page() {
  const seen: Options[] = []
  const pending = (options?: Options) => {
    seen.push(options ?? {})
    return new Promise((_resolve, reject) => options?.signal?.addEventListener('abort', () => reject(options.signal?.reason)))
  }
  const credentials = { get: pending, create: pending }
  const credential = { isConditionalMediationAvailable: () => Promise.resolve(true) }
  const g = globalThis as Record<string, unknown>
  const before = { navigator: Object.getOwnPropertyDescriptor(g, 'navigator'), credential: g.PublicKeyCredential }
  Object.defineProperty(g, 'navigator', { value: { credentials }, configurable: true })
  g.PublicKeyCredential = credential
  const restore = () => {
    if (before.navigator) Object.defineProperty(g, 'navigator', before.navigator)
    else delete g.navigator
    g.PublicKeyCredential = before.credential
  }
  return { credentials, credential, seen, restore }
}

describe('a passkey request where no passkey window opens (desktop#1143)', () => {
  let fake: ReturnType<typeof page>
  let waiting: number
  const heard = () => waiting++
  beforeEach(() => {
    vi.useFakeTimers()
    fake = page()
    waiting = 0
    globalThis.addEventListener(PASSKEY_WAITING_EVENT, heard)
    passkeysEnd(PASSKEY_WAITING_EVENT, PASSKEY_WAIT_MS)
  })
  afterEach(() => {
    globalThis.removeEventListener(PASSKEY_WAITING_EVENT, heard)
    fake.restore()
    vi.useRealTimers()
  })

  it('ends as a dismissed prompt does once a security key has had its time, and says it started', async () => {
    const asked = fake.credentials.get({ publicKey: {} })
    const ended = expect(asked).rejects.toMatchObject({ name: 'NotAllowedError' })
    expect(waiting).toBe(1)
    await vi.advanceTimersByTimeAsync(PASSKEY_WAIT_MS - 1)
    await vi.advanceTimersByTimeAsync(1)
    await ended
  })

  it('ends a new passkey (create) the same way', async () => {
    const ended = expect(fake.credentials.create({ publicKey: {} })).rejects.toMatchObject({ name: 'NotAllowedError' })
    await vi.advanceTimersByTimeAsync(PASSKEY_WAIT_MS)
    await ended
  })

  it("still ends when the page's own signal does, with the page's reason", async () => {
    const stop = new AbortController()
    const ended = expect(fake.credentials.get({ publicKey: {}, signal: stop.signal })).rejects.toBe('page stopped')
    stop.abort('page stopped')
    await ended
  })

  it('leaves passwords and the autofill offer as they are', () => {
    void fake.credentials.get({ password: true })
    void fake.credentials.get({ publicKey: {}, mediation: 'conditional' })
    expect(waiting).toBe(0)
    expect(fake.seen.every(options => options.signal === undefined)).toBe(true)
  })

  it('takes away the autofill offer, which would wait unseen', async () => {
    await expect(fake.credential.isConditionalMediationAvailable()).resolves.toBe(false)
  })
})

describe('where no passkey window opens', () => {
  it('is everywhere but Windows, whose Windows Hello window opens', () => {
    expect(passkeysCantOpen('darwin')).toBe(true)
    expect(passkeysCantOpen('linux')).toBe(true)
    expect(passkeysCantOpen('win32')).toBe(false)
  })
})
