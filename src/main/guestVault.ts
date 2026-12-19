/** The guest records' file: safeStorage-encrypted, in the app's data folder (guestAccess.ts). */
import { app, safeStorage } from 'electron'
import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from './atomicWrite'
import type { GuestVault } from './guestAccess'

// Read at use, as store.ts does: the folder can be set after this module loads.
const path = () => join(app.getPath('userData'), 'guest-access.json')

export const fileGuestVault: GuestVault = {
  available: () => safeStorage.isEncryptionAvailable(),
  read() {
    try {
      return safeStorage.decryptString(Buffer.from(readFileSync(path(), 'utf8'), 'base64'))
    } catch {
      return null
    }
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
    rmSync(path(), { force: true })
  },
}
