/** The guest records' file: safeStorage-encrypted, in the app's data folder (guestAccess.ts). */
import { app, safeStorage } from 'electron'
import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from './atomicWrite'
import type { GuestVault } from './guestAccess'

// Read at use, as store.ts does: the folder can be set after this module loads.
const path = () => join(app.getPath('userData'), 'guest-access.json')

export const fileGuestVault: GuestVault = {
  // On Linux Electron reports safeStorage available even when it chose the basic_text fallback, which
  // encrypts with a hardcoded key and is effectively the clear. Refuse that backend so guest keys are
  // never kept weakly, and leave any file an earlier secure run saved untouched (no save over it or reset).
  available: () => {
    if (!safeStorage.isEncryptionAvailable()) return false
    if (process.platform !== 'linux') return true
    try {
      return safeStorage.getSelectedStorageBackend() !== 'basic_text'
    } catch {
      return false
    }
  },
  // No file is no records; a file that can't be read or decrypted throws, so it's never written over.
  read() {
    let text: string
    try {
      text = readFileSync(path(), 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw error
    }
    return safeStorage.decryptString(Buffer.from(text, 'base64'))
  },
  write(text) {
    try {
      writeFileAtomic(path(), safeStorage.encryptString(text).toString('base64'), 0o600)
      return true
    } catch {
      return false
    }
  },
  clear() {
    try {
      rmSync(path(), { force: true })
      return true
    } catch {
      return false
    }
  },
}
