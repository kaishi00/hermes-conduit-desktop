import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const dir = mkdtempSync(join(tmpdir(), 'conduit-storage-'))
vi.mock('electron', () => ({ app: { getPath: () => dir } }))

const { BACKUP_UNREADABLE, STORAGE_MARK_KEY, restoreStorage } = await import('../src/shared/storageBackup')
const file = join(dir, 'local-storage.json')

type MainBackup = typeof import('../src/main/storageBackup')
let storageBackup: MainBackup['storageBackup']
let saveStorageBackup: MainBackup['saveStorageBackup']
let flushStorageBackup: MainBackup['flushStorageBackup']

describe('the main process copy of local storage', () => {
  beforeEach(async () => {
    vi.useFakeTimers()
    // A fresh module per test: the copy's state is the launch's state.
    vi.resetModules()
    const main = await import('../src/main/storageBackup')
    storageBackup = main.storageBackup
    saveStorageBackup = main.saveStorageBackup
    flushStorageBackup = main.flushStorageBackup
    rmSync(file, { force: true })
    rmSync(`${file}.corrupt`, { force: true })
  })
  afterEach(() => vi.useRealTimers())

  it('has none on a first launch, and writes a second after the last send', () => {
    expect(storageBackup()).toBeNull()
    saveStorageBackup({ mark: 'm', items: { 'conduit.voiceMode': 'qwen' } })
    saveStorageBackup({ mark: 'm', items: { 'conduit.voiceMode': 'gemini' } })
    expect(existsSync(file)).toBe(false)
    expect(storageBackup()).toEqual({ mark: 'm', items: { 'conduit.voiceMode': 'gemini' } })
    vi.advanceTimersByTime(1000)
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ mark: 'm', items: { 'conduit.voiceMode': 'gemini' } })
    expect(storageBackup()).toEqual({ mark: 'm', items: { 'conduit.voiceMode': 'gemini' } })
  })

  it('ignores a send that is not a copy', () => {
    saveStorageBackup({ items: {} })
    flushStorageBackup()
    expect(existsSync(file)).toBe(false)
  })

  it('keeps a torn file aside and starts with no copy', () => {
    writeFileSync(file, '{"mark":')
    expect(storageBackup()).toBeNull()
    expect(readFileSync(`${file}.corrupt`, 'utf8')).toBe('{"mark":')
  })

  it('leaves a file it cannot read alone for the launch', () => {
    // A folder where the file goes reads as EISDIR: there, but not readable, as a locked file is on Windows.
    mkdirSync(file)
    try {
      expect(storageBackup()).toBe(BACKUP_UNREADABLE)
      saveStorageBackup({ mark: 'n', items: {} })
      flushStorageBackup(true)
      expect(storageBackup()).toBe(BACKUP_UNREADABLE)
      expect(readdirSync(dir).filter(name => name.startsWith('local-storage.json.'))).toEqual([])
    } finally {
      rmSync(file, { recursive: true, force: true })
    }
  })

  it('writes a send that comes after the quit flush at once', () => {
    flushStorageBackup(true)
    saveStorageBackup({ mark: 'm', items: { late: 'yes' } })
    expect(JSON.parse(readFileSync(file, 'utf8')).items).toEqual({ late: 'yes' })
  })

  it('debounces again after a shutdown that was called off', () => {
    flushStorageBackup(true)
    vi.advanceTimersByTime(20_000)
    saveStorageBackup({ mark: 'm', items: { after: 'yes' } })
    expect(existsSync(file)).toBe(false)
    vi.advanceTimersByTime(1000)
    expect(JSON.parse(readFileSync(file, 'utf8')).items).toEqual({ after: 'yes' })
  })
})

describe('restore with storage nearly full', () => {
  it('leaves the store unmarked when the values do not all fit', () => {
    const map = new Map<string, string>()
    const limit = STORAGE_MARK_KEY.length + 1 + 'a'.length + 3
    const size = () => [...map].reduce((n, [key, value]) => n + key.length + value.length, 0)
    const storage = {
      get length() {
        return map.size
      },
      key: (i: number) => [...map.keys()][i] ?? null,
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (size() + k.length + v.length > limit) throw new Error('QuotaExceededError')
        map.set(k, v)
      },
      removeItem: (k: string) => map.delete(k)
    }
    // The mark takes most of the quota: written last, it would not fit after the values.
    const result = restoreStorage(storage, { mark: 'm', items: { a: '123', b: '456' } }, () => 'n')
    // All or nothing: a marked store with only `a` would replace the full copy with that partial set.
    expect(result.restored).toBe(0)
    expect(map.size).toBe(0)
  })
})
