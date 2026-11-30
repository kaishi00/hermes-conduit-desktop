/**
 * Keeps the copy of the renderer's local storage (shared/storageBackup.ts) in
 * the data folder, as local-storage.json. Windows send the whole store a
 * moment after it changes; the file is written a moment after the last one,
 * and once more as Conduit quits.
 */
import { app } from 'electron'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { keepUnreadable, writeFileAtomic } from './atomicWrite'
import { cleanBackup, type StorageBackup } from '../shared/storageBackup'

const path = () => join(app.getPath('userData'), 'local-storage.json')
const WRITE_DELAY_MS = 1000

let kept: StorageBackup | null | undefined
let pending: StorageBackup | null = null
let timer: ReturnType<typeof setTimeout> | null = null

/** The copy, or null when there's none yet. */
export function storageBackup(): StorageBackup | null {
  if (pending) return pending
  if (kept === undefined) {
    try {
      kept = cleanBackup(JSON.parse(readFileSync(path(), 'utf8')))
      if (!kept) keepUnreadable(path())
    } catch (e) {
      if ((e as { code?: unknown }).code !== 'ENOENT') keepUnreadable(path())
      kept = null
    }
  }
  return kept
}

/** A window's store, as it is now. Ignored when it isn't a copy. */
export function saveStorageBackup(raw: unknown): void {
  const backup = cleanBackup(raw)
  if (!backup) return
  pending = backup
  if (timer) clearTimeout(timer)
  timer = setTimeout(flushStorageBackup, WRITE_DELAY_MS)
}

/** Writes what's waiting now: as Conduit quits. */
export function flushStorageBackup(): void {
  if (timer) clearTimeout(timer)
  timer = null
  const backup = pending
  if (!backup) return
  pending = null
  try {
    writeFileAtomic(path(), JSON.stringify(backup))
    kept = backup
  } catch {
    // Disk full or blocked: the next change tries again.
    pending = pending ?? backup
  }
}
