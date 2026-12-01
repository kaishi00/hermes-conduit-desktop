import { describe, expect, it, vi } from 'vitest'
import { BACKUP_MAX, STORAGE_MARK_KEY, VALUE_MAX, cleanBackup, markNonEmptyStorage, restoreStorage, snapshot } from '../src/shared/storageBackup'

class MemoryStorage {
  map = new Map<string, string>()
  get length() {
    return this.map.size
  }
  key(i: number) {
    return [...this.map.keys()][i] ?? null
  }
  getItem(key: string) {
    return this.map.get(key) ?? null
  }
  setItem(key: string, value: string) {
    this.map.set(key, String(value))
  }
  removeItem(key: string) {
    this.map.delete(key)
  }
  clear() {
    this.map.clear()
  }
}

describe('local storage copy', () => {
  it('puts the voice mode back into a store that came up empty', () => {
    const real = new MemoryStorage()
    real.setItem(STORAGE_MARK_KEY, 'm1')
    real.setItem('conduit.voiceMode', 'gemini')
    real.setItem('conduit.geminiLiveVoice', 'Zephyr')
    const copy = cleanBackup(JSON.parse(JSON.stringify(snapshot(real, 'm1'))))
    expect(copy?.items[STORAGE_MARK_KEY]).toBeUndefined()

    const empty = new MemoryStorage()
    const result = restoreStorage(empty, copy, () => 'new')
    expect(result).toEqual({ mark: 'm1', restored: 2 })
    expect(empty.getItem('conduit.voiceMode')).toBe('gemini')
    expect(empty.getItem(STORAGE_MARK_KEY)).toBe('m1')
  })

  it('never touches the real store, so Classic picked (the key removed) stays Classic', () => {
    const real = new MemoryStorage()
    real.setItem(STORAGE_MARK_KEY, 'm1')
    const copy = { mark: 'm1', items: { 'conduit.voiceMode': 'gemini' } }
    expect(restoreStorage(real, copy, () => 'new')).toEqual({ mark: 'm1', restored: 0 })
    expect(real.getItem('conduit.voiceMode')).toBeNull()
  })

  it('marks a store with no copy yet and keeps what it holds', () => {
    const store = new MemoryStorage()
    store.setItem('conduit.voiceMode', 'gpt')
    expect(restoreStorage(store, null, () => 'fresh')).toEqual({ mark: 'fresh', restored: 0 })
    expect(store.getItem(STORAGE_MARK_KEY)).toBe('fresh')
    expect(store.getItem('conduit.voiceMode')).toBe('gpt')
  })

  it('marks a non-empty store whose copy could not be read, but not an empty one', () => {
    const empty = new MemoryStorage()
    expect(markNonEmptyStorage(empty, () => 'm')).toBeNull()
    expect(empty.getItem(STORAGE_MARK_KEY)).toBeNull()
    const store = new MemoryStorage()
    store.setItem('conduit.voiceMode', 'gpt')
    expect(markNonEmptyStorage(store, () => 'm')).toBe('m')
    expect(store.getItem(STORAGE_MARK_KEY)).toBe('m')
  })

  it('fills only what an unmarked store lacks', () => {
    const store = new MemoryStorage()
    store.setItem('conduit.voiceMode', 'gemini')
    restoreStorage(store, { mark: 'm', items: { 'conduit.voiceMode': 'grok', 'conduit.theme': 'dark' } }, () => 'x')
    expect(store.getItem('conduit.voiceMode')).toBe('gemini')
    expect(store.getItem('conduit.theme')).toBe('dark')
  })

  it('leaves large caches out and stays under the cap', () => {
    const store = new MemoryStorage()
    store.setItem('big', 'x'.repeat(VALUE_MAX + 1))
    store.setItem('small', 'y')
    expect(Object.keys(snapshot(store, 'm').items)).toEqual(['small'])
    const many = new MemoryStorage()
    for (let i = 0; i < 80; i++) many.setItem(`k${i}`, 'z'.repeat(VALUE_MAX - 10))
    const items = snapshot(many, 'm').items
    const size = Object.entries(items).reduce((n, [k, v]) => n + k.length + v.length, 0)
    expect(size).toBeLessThanOrEqual(BACKUP_MAX)
    expect(Object.keys(items).length).toBeGreaterThan(0)
  })

  it('refuses anything that is not a copy', () => {
    expect(cleanBackup(null)).toBeNull()
    expect(cleanBackup({ mark: '', items: {} })).toBeNull()
    expect(cleanBackup({ mark: 'm', items: [] })).toBeNull()
    expect(cleanBackup({ mark: 'm', items: { a: 1, b: 'ok' } })).toEqual({ mark: 'm', items: { b: 'ok' } })
  })
})

describe('keepStorageBackedUp', () => {
  it('sends the whole store a moment after a change, with its mark', async () => {
    vi.useFakeTimers()
    const listeners: Record<string, () => void> = {}
    vi.stubGlobal('window', { addEventListener: (name: string, fn: () => void) => (listeners[name] = fn), removeEventListener: () => {} })
    const { keepStorageBackedUp } = await import('../src/renderer/src/state/storageBackup')
    const store = new MemoryStorage()
    store.setItem(STORAGE_MARK_KEY, 'm1')
    const sent: unknown[] = []
    const stop = keepStorageBackedUp(store as unknown as Storage, backup => sent.push(backup))
    vi.advanceTimersByTime(2000)
    store.setItem('conduit.voiceMode', 'qwen')
    store.removeItem('conduit.voiceMode')
    store.setItem('conduit.voiceMode', 'grok')
    vi.advanceTimersByTime(2000)
    expect(sent.at(-1)).toEqual({ mark: 'm1', items: { 'conduit.voiceMode': 'grok' } })
    expect(sent).toHaveLength(2)
    store.setItem('conduit.theme', 'dark')
    listeners.pagehide!()
    expect(sent).toHaveLength(3)
    stop()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })
})
