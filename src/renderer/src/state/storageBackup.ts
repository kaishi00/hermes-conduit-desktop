/**
 * Sends local storage to the main process's copy a moment after it changes
 * (shared/storageBackup.ts), and as the window goes. Every window shares the
 * one store, so whichever sends last sends all of it.
 */
import { STORAGE_MARK_KEY, snapshot } from '../../../shared/storageBackup'

const SEND_DELAY_MS = 1500

export function keepStorageBackedUp(storage: Storage = localStorage, send: (backup: ReturnType<typeof snapshot>) => void = backup => window.conduit.saveStorage(backup)): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null
  const sendNow = () => {
    if (timer) clearTimeout(timer)
    timer = null
    let mark: string | null = null
    try {
      mark = storage.getItem(STORAGE_MARK_KEY)
    } catch {
      return
    }
    // The preload marks the store; one without a mark has nothing to say about the copy.
    if (mark) send(snapshot(storage, mark))
  }
  const changed = () => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(sendNow, SEND_DELAY_MS)
  }
  const proto = Object.getPrototypeOf(storage) as Storage
  const { setItem, removeItem, clear } = proto
  proto.setItem = function (this: Storage, key: string, value: string) {
    setItem.call(this, key, value)
    if (this === storage) changed()
  }
  proto.removeItem = function (this: Storage, key: string) {
    removeItem.call(this, key)
    if (this === storage) changed()
  }
  proto.clear = function (this: Storage) {
    clear.call(this)
    if (this === storage) changed()
  }
  window.addEventListener('pagehide', sendNow)
  // A first copy for a store marked just now, or written before this ran.
  changed()
  return () => {
    proto.setItem = setItem
    proto.removeItem = removeItem
    proto.clear = clear
    window.removeEventListener('pagehide', sendNow)
    if (timer) clearTimeout(timer)
  }
}
