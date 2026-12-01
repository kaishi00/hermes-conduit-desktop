/**
 * Keeps the copy of the renderer's local storage (shared/storageBackup.ts) in
 * the data folder, as local-storage.json. Windows send the whole store a
 * moment after it changes; the file is written a moment after the last one,
 * as Conduit quits, and at once for a window's last send after that.
 */
import { app } from 'electron'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { keepUnreadable, writeFileAtomic } from './atomicWrite'
import { BACKUP_UNREADABLE, cleanBackup, type StorageBackup } from '../shared/storageBackup'

const path = () => join(app.getPath('userData'), 'local-storage.json')
const WRITE_DELAY_MS = 1000

let kept: StorageBackup | null | undefined
/** The file was there and couldn't be read: it's left alone this launch. */
let unreadable = false
let pending: StorageBackup | null = null
let timer: ReturnType<typeof setTimeout> | null = null
let quitting = false
/** A shutdown that was called off: the final flush's immediacy goes back to the debounce. */
let finalReset: ReturnType<typeof setTimeout> | null = null
const FINAL_RESET_MS = 20_000

function read(): StorageBackup | null | typeof BACKUP_UNREADABLE {
  let text: string
  try {
    text = readFileSync(path(), 'utf8')
  } catch (e) {
    if ((e as { code?: unknown }).code === 'ENOENT') return null
    // Locked or refused (an antivirus scan, a share lock): once more, then left alone.
    try {
      text = readFileSync(path(), 'utf8')
    } catch {
      return BACKUP_UNREADABLE
    }
  }
  try {
    const backup = cleanBackup(JSON.parse(text))
    if (backup) return backup
  } catch {
    // Torn or not ours: kept aside below.
  }
  keepUnreadable(path())
  return null
}

/** The copy; null when there's none yet, BACKUP_UNREADABLE when the file is there but couldn't be read. */
export function storageBackup(): StorageBackup | null | typeof BACKUP_UNREADABLE {
  if (pending) return pending
  if (unreadable) return BACKUP_UNREADABLE
  if (kept === undefined) {
    const found = read()
    if (found === BACKUP_UNREADABLE) {
      unreadable = true
      return found
    }
    kept = found
  }
  return kept
}

/** A window's store, as it is now. Ignored when it isn't a copy, or the file couldn't be read this launch. */
export function saveStorageBackup(raw: unknown): void {
  const backup = cleanBackup(raw)
  if (!backup || unreadable) return
  pending = backup
  if (timer) clearTimeout(timer)
  // After the quit's flush no timer would fire: a closing window's last send is written now.
  if (quitting) flushStorageBackup()
  else timer = setTimeout(flushStorageBackup, WRITE_DELAY_MS)
}

/** Writes what's waiting now. `final`: Conduit is quitting, so what comes after is written at once. */
export function flushStorageBackup(final = false): void {
  if (final) {
    quitting = true
    if (finalReset) clearTimeout(finalReset)
    // A logoff or shutdown can be called off and Conduit runs on: the debounce comes back.
    finalReset = setTimeout(() => {
      quitting = false
      finalReset = null
    }, FINAL_RESET_MS)
  }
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
    pending = backup
  }
}
