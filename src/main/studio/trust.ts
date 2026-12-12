/**
 * The person's answers to render commands: kept in Conduit's own data folder, by production folder, never in the
 * production's own folder (a folder that arrives from someone else could carry its own permission to run a command).
 *
 * Held in memory and written through: a view asks for an answer per command on every change push, which during a
 * render is many times a second, and each of those would otherwise read and parse the file.
 */
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import type { CommandAnswer, CommandTrust } from './production'

type All = Record<string, Record<string, CommandAnswer>>

/**
 * The key a production's answers are kept under: its resolved path, its case folded on Windows and macOS, where
 * two spellings of one folder's path are the same folder, and its accents in one shape on macOS, whose file
 * system tells no normalization apart either. Studio only reads the answers of the folder it opened, so folding
 * can't hand one production another's answer; not folding it would ask again for every command.
 */
export function folderKey(folder: string, platform: NodeJS.Platform = process.platform): string {
  const abs = resolve(folder)
  if (platform === 'win32') return abs.toLowerCase()
  if (platform === 'darwin') return abs.normalize('NFD').toLowerCase()
  return abs
}

/**
 * A trust store over one answers file. `where` is asked each time, so an app's data folder is read when it is used
 * and not when this module is imported. `platform` is there for the systems' case rules to be tested.
 */
export function fileTrust(where: () => string, platform: NodeJS.Platform = process.platform): CommandTrust {
  let cache: { stamp: string; all: All } | null = null
  /** Size and time of the file, which say whether what is in memory is still what is on disk. */
  const stamp = (file: string): string => {
    try {
      const st = statSync(file)
      return `${st.size}:${st.mtimeMs}`
    } catch {
      return ''
    }
  }
  /**
   * What the file holds. `failed` when it is there and can't be read: the answers it holds are then unknown, so
   * nothing may be written back over them.
   */
  const load = (file: string): { all: All } | { failed: string } => {
    let text: string
    try {
      text = readFileSync(file, 'utf8')
    } catch (e) {
      // no answers yet is no failure; a file that is there and can't be read is one
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { all: {} }
      return { failed: String((e as Error).message || e) }
    }
    try {
      const parsed = JSON.parse(text) as unknown
      // a file that isn't the shape Studio writes (hand-edited, someone else's) holds no answers: ask again
      return { all: parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as All) : {} }
    } catch {
      // one that isn't JSON at all holds no answer Studio could read anyway
      return { all: {} }
    }
  }
  const read = (file: string): All => {
    const at = stamp(file)
    if (cache && cache.stamp === at) return cache.all
    const got = load(file)
    // a read that failed says nothing about what the file holds: answer nothing now, and keep nothing, so the
    // next ask reads the disk again instead of trusting an empty store
    if ('failed' in got) return {}
    cache = { stamp: at, all: got.all }
    return got.all
  }
  return {
    get(folder, key) {
      return read(where())[folderKey(folder, platform)]?.[key]
    },
    set(folder, key, answer) {
      const file = where()
      const at = stamp(file)
      const got = cache && cache.stamp === at ? { all: cache.all } : load(file)
      // answers that can't be read are not written over with what this one answer alone would make of them
      if ('failed' in got) throw new Error(`the answers to render commands can't be written: ${got.failed}`)
      const under = folderKey(folder, platform)
      const held = got.all[under]
      // a folder's entry that isn't what Studio writes (a hand-edit) is replaced, not merged into
      const entry = held && typeof held === 'object' && !Array.isArray(held) ? held : {}
      // a new object rather than the one in memory: an answer the write doesn't manage to keep is not read back
      const all: All = { ...got.all, [under]: { ...entry, [key]: answer } }
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file + '.tmp', JSON.stringify(all, null, 1))
      renameSync(file + '.tmp', file)
      cache = { stamp: stamp(file), all }
    }
  }
}
