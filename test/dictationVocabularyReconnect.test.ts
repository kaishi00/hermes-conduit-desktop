import { beforeEach, describe, expect, it, vi } from 'vitest'

// Issue 4858: a window that reconnects reads its Hermes' list again, so a change made on the phone meanwhile (or a
// route a plugin update brought back) arrives before Settings sends the list.
const hermes = { words: ['Conduit'], corrections: [] as { heard: string; written: string }[] }
let gets = 0
vi.mock('../src/renderer/src/gateway', () => ({
  pinnedHttp: () => async (method: string) => {
    if (method === 'GET') gets++
    return { vocabulary: hermes }
  }
}))

const { followVocabularyHost, readVocabulary } = await import('../src/renderer/src/state/dictationVocabulary')

describe('dictation words across a reconnect (issue 4858)', () => {
  let store: Map<string, string>
  beforeEach(() => {
    store = new Map()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key)
    })
  })

  it('reads the list again when the window is back, keeping its host meanwhile', async () => {
    let onStatus: (status: { phase: string; url?: string }) => void = () => {}
    vi.stubGlobal('window', {
      dispatchEvent: () => true,
      conduit: {
        onStatus: (listener: typeof onStatus) => void (onStatus = listener),
        status: () => new Promise(() => {})
      }
    })
    followVocabularyHost()
    onStatus({ phase: 'open', url: 'h' })
    await vi.waitFor(() => expect(readVocabulary('h').words).toEqual(['Conduit']))
    expect(gets).toBe(1)

    onStatus({ phase: 'reconnecting', url: 'h' })
    hermes.words = ['Conduit', 'Phone']
    expect(readVocabulary().words).toEqual(['Conduit'])
    onStatus({ phase: 'open', url: 'h' })
    await vi.waitFor(() => expect(readVocabulary('h').words).toEqual(['Conduit', 'Phone']))
    expect(gets).toBe(2)
  })
})
