import type { ConduitApi, LiveSocketEvent } from '../../../shared/ipc'

type Bridge = Pick<ConduitApi, 'talkSttOpen' | 'liveSend' | 'liveClose' | 'onLive'>

function pcmBytes(samples: Float32Array): Uint8Array {
  const out = new Uint8Array(samples.length * 2)
  const view = new DataView(out.buffer)
  for (let i = 0; i < samples.length; ++i) {
    const value = Math.max(-1, Math.min(1, samples[i] ?? 0))
    view.setInt16(i * 2, Math.round(value * (value < 0 ? 32768 : 32767)), true)
  }
  return out
}

/** null means use the recording fallback; the empty string is valid silence. */
export function talkDictation(bridge: Bridge, host: string, rate: number, finalMs = 1200) {
  let id: string | undefined
  let open = false
  let ended = false
  let stopRequested = false
  let heardSeconds = 0
  let timer: ReturnType<typeof setTimeout>
  let queue: Uint8Array[] = []
  let early: LiveSocketEvent[] = []
  let complete!: (text: string | null) => void
  const final = new Promise<string | null>(resolve => { complete = resolve })
  const cleanup = (value: string | null) => {
    if (ended) return
    ended = true
    clearTimeout(timer)
    queue = []
    early = []
    unsubscribe()
    if (id) bridge.liveClose(id)
    complete(value)
  }
  const flush = () => {
    if (!id || !open || ended) return
    for (const data of queue) bridge.liveSend(id, data)
    queue = []
    if (stopRequested) bridge.liveSend(id, '{"eos":true}')
  }
  const handle = (event: LiveSocketEvent) => {
    if (ended) return
    if (!id) {
      if (early.length < 8) early.push(event)
      return
    }
    if (event.id !== id) return
    if (event.type === 'open') {
      open = true
      if (!stopRequested) clearTimeout(timer)
      bridge.liveSend(id, JSON.stringify({ sample_rate: rate }))
      flush()
    } else if (event.type === 'close' || event.type === 'error') cleanup(null)
    else if (event.type === 'message') {
      try {
        const message: unknown = JSON.parse(event.data)
        if (!message || typeof message !== 'object') return
        const value = message as { type?: unknown; transcript?: unknown }
        if (value.type === 'error') cleanup(null)
        else if (value.type === 'final') {
          cleanup(stopRequested && typeof value.transcript === 'string' ? value.transcript.slice(0, 2100).trim() : null)
        }
      } catch { cleanup(null) }
    }
  }
  const unsubscribe = bridge.onLive(handle)
  // Opening and queueing are bounded. A late open is closed, never fed discarded audio.
  timer = setTimeout(() => cleanup(null), 2500)
  void bridge.talkSttOpen(host).then(result => {
    if (!result.ok) { cleanup(null); return }
    if (ended) { bridge.liveClose(result.id); return }
    id = result.id
    const pending = early
    early = []
    for (const event of pending) handle(event)
  }, () => cleanup(null))
  return {
    push(samples: Float32Array) {
      if (ended || stopRequested) return
      heardSeconds += samples.length / rate
      if (heardSeconds > 21 || (!open && heardSeconds > 1)) { cleanup(null); return }
      const bytes = pcmBytes(samples)
      if (id && open) bridge.liveSend(id, bytes)
      else queue.push(bytes)
    },
    finish(clipSeconds: number) {
      if (ended || stopRequested) return final
      // No silent prefix loss if a device's live capture stalled, or a very short tap.
      if (heardSeconds < 0.15 || clipSeconds - heardSeconds > 0.15) { cleanup(null); return final }
      stopRequested = true
      clearTimeout(timer)
      timer = setTimeout(() => cleanup(null), finalMs)
      flush()
      return final
    },
    cancel() { cleanup(null) }
  }
}
