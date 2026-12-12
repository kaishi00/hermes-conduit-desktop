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

/**
 * The key a production's answers are kept under: its resolved path, its case folded on Windows and macOS, where
 * two spellings of one folder's path are the same folder. Studio only reads the answers of the folder it opened,
 * so folding case can't hand one production another's answer; not folding it would ask again for every command.
 */
export function folderKey(folder: string, platform: NodeJS.Platform = process.platform): string {
  const abs = resolve(folder)
  return platform === 'win32' || platform === 'darwin' ? abs.toLowerCase() : abs
}

/**
 * A trust store over one answers file. `where` is asked each time, so an app's data folder is read when it is used
 * and not when this module is imported. `platform` is there for the systems' case rules to be tested.
 */
export function fileTrust(where: () => string, platform: NodeJS.Platform = process.platform): CommandTrust {
  let cache: { stamp: string; all: Record<string, Record<string, CommandAnswer>> } | null = null
  /** Size and time of the file, which say whether what is in memory is still what is on disk. */
  const stamp = (file: string): string => {
    try {
      const st = statSync(file)
      return `${st.size}:${st.mtimeMs}`
    } catch {
      return ''
    }
  }
  const read = (file: string): Record<string, Record<string, CommandAnswer>> => {
    const at = stamp(file)
    if (cache && cache.stamp === at) return cache.all
    let all: Record<string, Record<string, CommandAnswer>> = {}
    try {
      all = JSON.parse(readFileSync(file, 'utf8')) as Record<string, Record<string, CommandAnswer>>
    } catch {
      // no answers yet, or one that can't be read: ask again rather than run anything
    }
    cache = { stamp: at, all }
    return all
  }
  return {
    get(folder, key) {
      return read(where())[folderKey(folder, platform)]?.[key]
    },
    set(folder, key, answer) {
      const file = where()
      const all = read(file)
      ;(all[folderKey(folder, platform)] ||= {})[key] = answer
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file + '.tmp', JSON.stringify(all, null, 1))
      renameSync(file + '.tmp', file)
      cache = { stamp: stamp(file), all }
    }
  }
}
