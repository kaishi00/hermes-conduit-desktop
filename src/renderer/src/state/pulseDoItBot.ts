import { keptAnswersHost } from './keptAnswers'

/**
 * Settings > Pulse > Do it: the bot whose Bot Chat Do it opens for a card from no chat, or from a
 * chat Pulse says is a poor place to act (a messaging app's or a quiet one, issue 3827), in place
 * of a new chat. Kept on this computer per dashboard, as the phone keeps its own per dashboard; the
 * desktop works without a phone (Eric 2026-11-19). The key ends with the address, so Edit
 * Connection moves it (hostData.ts).
 */
const PREFIX = 'conduit.pulseDoItBot.v1.'

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>

/** The bot saved for Do it on `host`, by profile name; null for a new chat. */
export function savedDoItBot(host: string = keptAnswersHost(), storage: Storage = localStorage): string | null {
  if (!host) return null
  try {
    return storage.getItem(PREFIX + host) || null
  } catch {
    return null
  }
}

/** Saves the bot for Do it on `host`; null goes back to a new chat. */
export function saveDoItBot(name: string | null, host: string = keptAnswersHost(), storage: Storage = localStorage): void {
  if (!host) return
  try {
    if (name) storage.setItem(PREFIX + host, name)
    else storage.removeItem(PREFIX + host)
  } catch {
    // Storage blocked: Do it opens a new chat, as before.
  }
}
