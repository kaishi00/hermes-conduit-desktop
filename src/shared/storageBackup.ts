/**
 * A copy of the app's local storage, kept by the main process beside
 * settings.json, so the choices kept only on this computer (the voice mode,
 * live voices, consents, appearance, the installation id…) survive Chromium
 * starting the app with empty local storage. That happened after a relaunch
 * whose store couldn't be opened: the app came up as if new, Classic voice
 * and all, and what it saved went to files the next launch didn't read.
 *
 * Local storage holds a mark that the copy holds too. A store without it is
 * one that came up empty, so every value of the copy it lacks goes back in,
 * before the page's own scripts read it (the preload restores). A store with
 * the mark is the real one and is never touched. Values over VALUE_MAX
 * (caches of chats and answers, which fill again) are left out of the copy.
 */

export const STORAGE_MARK_KEY = 'conduit.storageMark'
export const VALUE_MAX = 64 * 1024
export const BACKUP_MAX = 4 * 1024 * 1024

export interface StorageBackup {
  mark: string
  items: Record<string, string>
}

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>

/** The copy as read from disk or sent over IPC; null for anything else. */
export function cleanBackup(raw: unknown): StorageBackup | null {
  if (!raw || typeof raw !== 'object') return null
  const { mark, items } = raw as { mark?: unknown; items?: unknown }
  if (typeof mark !== 'string' || !mark || mark.length > 100 || !items || typeof items !== 'object' || Array.isArray(items)) return null
  const clean: Record<string, string> = {}
  let size = 0
  for (const [key, value] of Object.entries(items as Record<string, unknown>)) {
    if (typeof value !== 'string' || value.length > VALUE_MAX || key.length > 1000) continue
    size += key.length + value.length
    if (size > BACKUP_MAX) break
    clean[key] = value
  }
  return { mark, items: clean }
}

/** What the copy keeps of `storage`: every value up to VALUE_MAX, smallest first once the whole passes BACKUP_MAX. */
export function snapshot(storage: Storage, mark: string): StorageBackup {
  const entries: [string, string][] = []
  try {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i)
      if (key === null || key === STORAGE_MARK_KEY) continue
      const value = storage.getItem(key)
      if (value !== null && value.length <= VALUE_MAX) entries.push([key, value])
    }
  } catch {
    // Storage blocked: what was read so far.
  }
  entries.sort((a, b) => a[0].length + a[1].length - (b[0].length + b[1].length))
  const items: Record<string, string> = {}
  let size = 0
  for (const [key, value] of entries) {
    size += key.length + value.length
    if (size > BACKUP_MAX) break
    items[key] = value
  }
  return { mark, items }
}

/**
 * Marks a non-empty store whose copy couldn't be read this launch, so a value
 * removed then isn't put back from the older copy next launch. An empty store
 * stays unmarked: it has nothing to say about the copy. Returns the mark it
 * found or made, or null for an empty or blocked store.
 */
export function markNonEmptyStorage(storage: Storage, newMark: () => string): string | null {
  try {
    const current = storage.getItem(STORAGE_MARK_KEY)
    if (current) return current
    if (!storage.length) return null
    const mark = newMark()
    storage.setItem(STORAGE_MARK_KEY, mark)
    return mark
  } catch {
    return null
  }
}

/**
 * Puts the copy back into a store that came up empty, and gives the store its
 * mark. Returns the mark the store now has and how many values came back;
 * `newMark` names a store that never had a copy.
 */
export function restoreStorage(storage: Storage, backup: StorageBackup | null, newMark: () => string): { mark: string; restored: number } {
  let current: string | null = null
  try {
    current = storage.getItem(STORAGE_MARK_KEY)
  } catch {
    return { mark: backup?.mark ?? newMark(), restored: 0 }
  }
  if (current) return { mark: current, restored: 0 }
  const mark = backup?.mark ?? newMark()
  // The mark first: if the values fill the quota, the store is still marked and can send a copy.
  try {
    storage.setItem(STORAGE_MARK_KEY, mark)
  } catch {
    // Storage blocked: nothing is copied this launch.
    return { mark, restored: 0 }
  }
  let restored = 0
  const added: string[] = []
  let failed = false
  // A value that won't go in (storage full) fails the whole restore below, not just itself.
  for (const [key, value] of Object.entries(backup?.items ?? {})) {
    try {
      if (key === STORAGE_MARK_KEY || storage.getItem(key) !== null) continue
      storage.setItem(key, value)
      added.push(key)
      restored++
    } catch {
      failed = true
    }
  }
  if (failed) {
    // All or nothing: a marked store holding only part of the copy would replace the full copy with it.
    for (const key of added) {
      try {
        storage.removeItem(key)
      } catch {
        // Left as it is; the store stays unmarked below.
      }
    }
    try {
      storage.removeItem(STORAGE_MARK_KEY)
    } catch {
      // A mark that can't be removed is the one case a partial store can still send.
    }
    return { mark, restored: 0 }
  }
  return { mark, restored }
}

/** What the main process answers when local-storage.json is there but couldn't be read (locked, no access): the preload then leaves the store unmarked, so nothing overwrites the copy this launch. */
export const BACKUP_UNREADABLE = 'unreadable'
