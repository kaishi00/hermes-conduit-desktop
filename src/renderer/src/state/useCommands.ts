import { useEffect, useRef, useState } from 'react'
import { gateway } from '../gateway'
import { builtInCommands, normalizeCatalog, type SlashCommand } from './slash'

const listeners = new Set<() => void>()

/** Hermes' commands changed (`/reload-skills`): every composer reads its catalog again. */
export function catalogChanged(): void {
  for (const listener of listeners) listener()
}

/**
 * The slash commands a chat under `profile` takes: Hermes' catalog, or the built-in few when it can't be read.
 * `chatOpening`: the chat on screen is still being read back. Hermes answers one connection's requests one at a
 * time, so a catalog read (seconds on a busy host) sent as a chat opened held that chat's resume behind it (phone
 * issue 4264): the read waits for the open, once per connection and profile, and the built-in few stand in.
 */
export function useCommands(profile: string | undefined, connected: boolean, chatOpening = false): SlashCommand[] {
  const [commands, setCommands] = useState<SlashCommand[]>(() => builtInCommands())
  const [reads, setReads] = useState(0)
  /** The profile and catalog change the last read was for, while connected. */
  const readFor = useRef<string | null>(null)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    const again = () => setReads(n => n + 1)
    listeners.add(again)
    return () => {
      mounted.current = false
      listeners.delete(again)
    }
  }, [])
  useEffect(() => {
    if (!connected) {
      readFor.current = null
      return
    }
    const key = `${profile ?? ''}\n${reads}`
    if (readFor.current === key) return
    if (chatOpening) {
      // A read for another profile still out is no longer this composer's: its answer mustn't land here.
      readFor.current = null
      return
    }
    readFor.current = key
    // Only the newest read answers: a profile switched meanwhile has a read of its own.
    const current = () => mounted.current && readFor.current === key
    gateway
      .rpc('commands.catalog', profile ? { profile } : {})
      .then(raw => current() && setCommands(normalizeCatalog(raw)))
      .catch(() => {
        if (!current()) return
        setCommands(builtInCommands())
        // Read again on the next chance (an open settling, a reconnect), not only on a profile or catalog change.
        readFor.current = null
      })
  }, [profile, connected, reads, chatOpening])
  return commands
}
