import { useEffect, useState } from 'react'
import { gateway } from '../gateway'
import { builtInCommands, normalizeCatalog, type SlashCommand } from './slash'

const listeners = new Set<() => void>()

/** Hermes' commands changed (`/reload-skills`): every composer reads its catalog again. */
export function catalogChanged(): void {
  for (const listener of listeners) listener()
}

/** The slash commands a chat under `profile` takes: Hermes' catalog, or the built-in few when it can't be read. */
export function useCommands(profile: string | undefined, connected: boolean): SlashCommand[] {
  const [commands, setCommands] = useState<SlashCommand[]>(() => builtInCommands())
  const [reads, setReads] = useState(0)
  useEffect(() => {
    const again = () => setReads(n => n + 1)
    listeners.add(again)
    return () => {
      listeners.delete(again)
    }
  }, [])
  useEffect(() => {
    if (!connected) return
    let live = true
    gateway
      .rpc('commands.catalog', profile ? { profile } : {})
      .then(raw => live && setCommands(normalizeCatalog(raw)))
      .catch(() => live && setCommands(builtInCommands()))
    return () => {
      live = false
    }
  }, [profile, connected, reads])
  return commands
}
