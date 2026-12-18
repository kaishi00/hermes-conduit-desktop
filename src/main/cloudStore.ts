/**
 * Keeps the Hermes Cloud sign-in (hermesCloud.ts) between launches: the portal's
 * tokens, encrypted with the system keychain through Electron's safeStorage as the
 * hosts' secrets are (store.ts), and the addresses the portal last listed. Where
 * the keychain isn't available the sign-in lasts for this launch only.
 */
import { app, safeStorage } from 'electron'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from './atomicWrite'
import type { CloudState, CloudStorage } from './hermesCloud'

const path = () => join(app.getPath('userData'), 'hermes-cloud.json')

export function createCloudFileStorage(): CloudStorage {
  let memory: CloudState | null = null
  return {
    load() {
      if (memory) return memory
      if (!safeStorage.isEncryptionAvailable()) return null
      try {
        const stored = JSON.parse(readFileSync(path(), 'utf8')) as { secret?: unknown }
        if (typeof stored.secret !== 'string') return null
        const state = JSON.parse(safeStorage.decryptString(Buffer.from(stored.secret, 'base64'))) as CloudState
        memory = state && typeof state === 'object' && typeof state.portal === 'string' ? state : null
      } catch {
        // Nothing kept yet, or kept by another user or machine: sign in again.
        memory = null
      }
      return memory
    },
    save(state) {
      memory = state
      if (!safeStorage.isEncryptionAvailable()) return
      try {
        writeFileAtomic(path(), JSON.stringify({ secret: safeStorage.encryptString(JSON.stringify(state)).toString('base64') }), 0o600)
      } catch {
        // A full disk: the sign-in lasts for this launch.
      }
    }
  }
}
