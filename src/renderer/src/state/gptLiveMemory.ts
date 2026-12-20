import { gateway } from '../gateway'
import { MEMORY_PATH, memoryText, withProfile } from './gptLive'
import { MEMORY_RECALL_PATH } from './liveCall'
import { GptLiveRecall } from './gptLiveRecall'

// The old global switch authorized a startup snapshot only. It must never
// silently authorize sending transcripts to a provider, even on the same host.
const legacy = 'conduit.gptLiveMemory'
const changed = 'conduit:gpt-live-memory'
export type Sharing = 'off' | 'startup' | 'automatic'

export function gptLiveMemory(host: string, profile = 'default') {
  const key = `${legacy}:${JSON.stringify([host, profile || 'default'])}`
  // An opt-out and back in from a different window must invalidate a pending
  // result even before this window processes its queued storage events.
  function token(): string {
    if (!host) return 'off'
    try {
      return localStorage.getItem(key) ?? (localStorage.getItem(legacy) === 'true' ? 'startup' : 'off')
    } catch {
      return 'off'
    }
  }
  function read(): Sharing {
    const value = token()
    if (value.startsWith('automatic:')) return 'automatic'
    return value === 'startup' ? 'startup' : 'off'
  }
  function set(mode: Sharing) {
    if (!host || read() === mode) return
    try {
      localStorage.setItem(key, mode === 'automatic' ? `automatic:${crypto.randomUUID()}` : mode)
    } catch {
      // Never authorize a lookup from an unpersisted setting.
      if (mode !== 'automatic') {
        try {
          localStorage.removeItem(key)
        } catch {
          // Inaccessible storage also fails closed in token().
        }
      }
    }
    window.dispatchEvent(new CustomEvent(changed, { detail: key }))
  }
  function subscribe(notify: () => void) {
    const sameWindow = (event: Event) => { if ((event as CustomEvent).detail === key) notify() }
    const anotherWindow = (event: StorageEvent) => { if (!event.key || event.key === key || event.key === legacy) notify() }
    window.addEventListener(changed, sameWindow)
    window.addEventListener('storage', anotherWindow)
    return () => {
      window.removeEventListener(changed, sameWindow)
      window.removeEventListener('storage', anotherWindow)
    }
  }
  return { read, set, subscribe, token }
}
/** One call, including its reconnects. Only the call's owner changes consent;
 * the profile currently being viewed in Settings is not necessarily that one. */
export class CallMemory {
  readonly recall: GptLiveRecall
  private readonly sharing: ReturnType<typeof gptLiveMemory>
  private readonly unsubscribe: () => void
  private generation = ''
  private read?: AbortController
  private startup = ''
  private stopped = false
  private connected = false

  constructor(private host: string, private profile: string | undefined, deliver: (text: string) => boolean, ready: () => boolean) {
    this.sharing = gptLiveMemory(host, profile)
    this.recall = new GptLiveRecall(
      (body, timeout, signal) => gateway.http('POST', withProfile(MEMORY_RECALL_PATH, profile), body, timeout, signal, host),
      deliver,
      () => this.connected && this.current() && ready()
    )
    this.unsubscribe = this.sharing.subscribe(() => {
      if (this.generation === this.sharing.token()) return
      this.startup = ''
      if (this.connected) void this.configure(false)
    })
  }

  current() {
    return !this.stopped && this.sharing.token() === this.generation
  }

  snapshot() {
    return this.current() ? this.startup : ''
  }

  async configure(initial: boolean) {
    if (this.stopped) return
    if (!this.current()) this.startup = ''
    this.connected = true
    this.read?.abort()
    const read = this.read = new AbortController()
    this.generation = this.sharing.token()
    const mode = this.sharing.read()
    const context = mode === 'automatic' || (initial && mode === 'startup')
      ? gateway.http('GET', withProfile(MEMORY_PATH, this.profile), undefined, undefined, read.signal, this.host).catch(() => null)
      : undefined
    this.recall.configure(mode === 'automatic', context, !initial)
    if (initial && context) {
      const response = await context
      if (!read.signal.aborted && this.current()) this.startup = memoryText(response)
    }
  }

  disconnect() {
    this.connected = false
    this.read?.abort()
    this.recall.stop()
  }

  stop() {
    this.stopped = true
    this.startup = ''
    this.unsubscribe()
    this.disconnect()
  }
}
