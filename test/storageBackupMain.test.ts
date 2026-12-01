import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const dir = mkdtempSync(join(tmpdir(), 'conduit-storage-'))
vi.mock('electron', () => ({ app: { getPath: () => dir } }))

const { flushStorageBackup, resetStorageBackupForTests, saveStorageBackup, storageBackup } = await import('../src/main/storageBackup')
const { BACKUP_UNREADABLE, restoreStorage } = await import('../src/shared/storageBackup')
const file = join(dir, 'local-storage.json')

describe('the main process copy of local storage', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    resetStorageBackupForTests()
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
    resetStorageBackupForTests()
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
})

describe('restore with storage nearly full', () => {
  it('puts back what fits and still marks the store', () => {
    const map = new Map<string, string>()
    const storage = {
      get length() {
        return map.size
      },
      key: (i: number) => [...map.keys()][i] ?? null,
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (k === 'huge') throw new Error('QuotaExceededError')
        map.set(k, v)
      }
    }
    const result = restoreStorage(storage, { mark: 'm', items: { huge: 'x', 'conduit.voiceMode': 'gemini' } }, () => 'n')
    expect(result.restored).toBe(1)
    expect(map.get('conduit.voiceMode')).toBe('gemini')
    expect(map.get('conduit.storageMark')).toBe('m')
  })
})
