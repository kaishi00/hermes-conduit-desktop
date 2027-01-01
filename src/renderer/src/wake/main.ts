/**
 * The wake listener (hidden window): Vosk, offline, on the microphone,
 * matching what it hears against the phrases with the phone's rules.
 * Audio goes only to the recognizer in this window; nothing is kept.
 */
import { createModel } from 'vosk-browser'
import { wakeModelFolder } from '../../../shared/wakeModel'
import { matchWakePhrase } from '../../../shared/wakePhrase'
import { pruneWakeModelCopies } from '../state/wakeModelCopies'

type Report = { kind: 'words'; text: string; clean?: boolean } | { kind: 'heard'; index: number } | { kind: 'listening' } | { kind: 'failed'; error: string }
declare global {
  interface Window {
    wakeHost: {
      modelUrl(): Promise<string>
      onRelease(listener: () => void): () => void
      onNextHold(listener: () => void): () => void
      onPhrases(listener: (phrases: string[]) => void): () => void
      onFinish(listener: () => void): void
      report(report: Report): void
    }
  }
}

/** After a phrase is heard, the same words aren't heard again for a moment. */
const QUIET_MS = 3000
/** One audio buffer (4096 samples) at 44.1 kHz, and a little. */
const TAIL_MS = 120

let phrases: string[] = []
window.wakeHost.onPhrases(next => {
  phrases = next
})

type LocalModel = Awaited<ReturnType<typeof createModel>>

/** Each explicit hold owns a fresh microphone, AudioContext and recognizer.
 * Only the immutable model may stay when the caller accepts a clean stop. */
async function localHold(model: LocalModel): Promise<string> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } })
  let context: AudioContext | undefined
  try {
    const ctx = new AudioContext()
    context = ctx
    const recognizer = new model.KaldiRecognizer(ctx.sampleRate)
    const source = ctx.createMediaStreamSource(stream)
    const processor = ctx.createScriptProcessor(4096, 1, 1)
    const silent = ctx.createGain()
    silent.gain.value = 0
    return await new Promise<string>((resolve, reject) => {
      let pending = 0
      let listeningAt = 0
      let delivered = 0
      let state: 'opening' | 'holding' | 'draining' | 'final' | 'done' = 'opening'
      let words = ''
      let close: Promise<void> | undefined
      let offRelease = () => {}
      const track = stream.getAudioTracks()[0]
      function stopAudio(): Promise<void> {
        if (close) return close
        ctx.removeEventListener('statechange', audioState)
        track?.removeEventListener('ended', interrupted)
        track?.removeEventListener('mute', muted)
        track?.removeEventListener('unmute', audioState)
        stream.getTracks().forEach(t => t.stop())
        processor.onaudioprocess = null
        source.disconnect()
        processor.disconnect()
        silent.disconnect()
        close = ctx.close()
        return close
      }
      function fail(error: unknown) {
        if (state === 'done') return
        state = 'done'
        words = ''
        offRelease()
        recognizer.remove()
        void stopAudio().then(() => reject(error), () => reject(error))
      }
      function interrupted() {
        if (state === 'opening' || state === 'holding') fail(new Error('audio interrupted'))
      }
      // A live track can temporarily supply silence while Web Audio keeps
      // running. Once listening, even a brief gap can lose a negation.
      function muted() {
        if (state === 'holding') interrupted()
      }
      function audioState() {
        if (!track || track.readyState === 'ended' || ctx.state === 'closed') return interrupted()
        const ready = ctx.state === 'running' && !track.muted
        if (state === 'opening' && ready) {
          listeningAt = ctx.currentTime
          state = 'holding'
          window.wakeHost.report({ kind: 'listening' })
        } else if (state === 'holding') {
          // Chromium can reuse ScriptProcessor's two input buffers during a
          // renderer stall, even with a live track. Check the audio clock on
          // callbacks and release. Recognition can lag independently.
          const elapsed = Math.round((ctx.currentTime - listeningAt) * ctx.sampleRate)
          if (!ready || elapsed - delivered >= 3 * processor.bufferSize) interrupted()
        }
      }
      // vosk-browser queues one reply per input buffer. Drain these before
      // asking for its untagged final reply, which would otherwise be ambiguous.
      function flush() {
        if (state !== 'draining' || pending) return
        state = 'final'
        try { recognizer.retrieveFinalResult() } catch (e) { fail(e) }
      }
      function ack() {
        if (pending > 0) pending--
        flush()
      }
      recognizer.on('partialresult', ack)
      recognizer.on('result', message => {
        if (state === 'done') return
        const text = (message as { result: { text: string } }).result.text.trim()
        if (text) words = (words ? words + ' ' + text : text).slice(0, 2100)
        if (state !== 'final') { ack(); return }
        state = 'done'
        const finalWords = words
        words = ''
        offRelease()
        recognizer.remove()
        void stopAudio().then(() => resolve(finalWords), reject)
      })
      recognizer.on('error', fail)
      processor.onaudioprocess = event => {
        audioState()
        if (state !== 'holding') return
        delivered += event.inputBuffer.length
        try { recognizer.acceptWaveform(event.inputBuffer); pending++ } catch (e) { fail(e) }
      }
      ctx.addEventListener('statechange', audioState)
      track?.addEventListener('ended', interrupted)
      track?.addEventListener('mute', muted)
      track?.addEventListener('unmute', audioState)
      offRelease = window.wakeHost.onRelease(() => {
        if (state !== 'holding') return
        // Release can precede a queued track or context notification.
        audioState()
        if (state !== 'holding') return
        state = 'draining'
        void stopAudio().catch(fail)
        flush()
      })
      source.connect(processor)
      processor.connect(silent)
      silent.connect(ctx.destination)
      audioState()
    })
  } catch (e) {
    stream.getTracks().forEach(t => t.stop())
    if (context && context.state !== 'closed') await context.close().catch(() => undefined)
    throw e
  }
}

function installHold(model: LocalModel) {
  let active = false
  async function held() {
    if (active) return
    active = true
    try {
      const text = await localHold(model)
      active = false
      window.wakeHost.report({ kind: 'words', text, clean: true })
    } catch {
      active = false
      window.wakeHost.report({ kind: 'failed', error: '' })
    }
  }
  window.wakeHost.onNextHold(() => void held())
  void held()
}

async function start() {
  // One address per download (issue 1462): the engine unpacks the model into a folder named after it, once, and
  // reads every folder it finds into memory, so any other folder goes first.
  const classic = location.hash === '#classic'
  const command = location.hash === '#command'
  const hold = location.hash === '#hold'
  const url = await window.wakeHost.modelUrl()
  await pruneWakeModelCopies(wakeModelFolder(url)).catch(() => undefined)
  const model = await createModel(url, -1)
  if (hold) return installHold(model)
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } })
  const context = new AudioContext()
  const recognizer = new model.KaldiRecognizer(context.sampleRate)
  let quietUntil = 0
  const hear = (text: string) => {
    if (!text || Date.now() < quietUntil) return
    const index = matchWakePhrase(text, phrases)
    if (index < 0) return
    quietUntil = Date.now() + QUIET_MS
    recognizer.retrieveFinalResult()
    window.wakeHost.report({ kind: 'heard', index })
  }
  let finish: (() => void) | null = null
  if (command) {
    // Voice Control: everything said until it's told to finish, pauses included. The microphone closes first, then the
    // engine's last words come as one more result, empty when there were none.
    const heard: string[] = []
    let ending = false
    let finished = false
    recognizer.on('result', message => {
      const text = (message as { result: { text: string } }).result.text.trim()
      if (text) heard.push(text)
      if (!ending || finished) return
      finished = true
      window.wakeHost.report({ kind: 'words', text: heard.join(' ') })
    })
    const track = stream.getAudioTracks()[0]
    track?.addEventListener('ended', () => !ending && window.wakeHost.report({ kind: 'failed', error: '' }))
    finish = () => {
      if (ending) return
      // The buffer being filled holds the end of the last word.
      setTimeout(() => {
        ending = true
        stream.getTracks().forEach(t => t.stop())
        recognizer.retrieveFinalResult()
      }, TAIL_MS)
    }
  } else if (classic) {
    // One endpointed utterance only. Never match wake phrases or send partial words.
    let finished = false
    recognizer.on('result', message => {
      const text = (message as { result: { text: string } }).result.text.trim()
      if (finished || !text) return
      finished = true
      stream.getTracks().forEach(track => track.stop())
      window.wakeHost.report({ kind: 'words', text })
    })
    stream.getAudioTracks()[0]?.addEventListener('ended', () => window.wakeHost.report({ kind: 'failed', error: '' }))
  } else {
    recognizer.on('partialresult', message => hear((message as { result: { partial: string } }).result.partial))
    recognizer.on('result', message => hear((message as { result: { text: string } }).result.text))
  }
  const source = context.createMediaStreamSource(stream)
  // A ScriptProcessor runs only when connected to the output: through a silent gain, so nothing plays.
  const processor = context.createScriptProcessor(4096, 1, 1)
  const silent = context.createGain()
  silent.gain.value = 0
  processor.onaudioprocess = event => {
    try {
      recognizer.acceptWaveform(event.inputBuffer)
    } catch {
      // A dropped buffer: the next one goes on.
    }
  }
  source.connect(processor)
  processor.connect(silent)
  silent.connect(context.destination)
  if (finish) window.wakeHost.onFinish(finish)
  window.wakeHost.report({ kind: 'listening' })
}

start().catch(e => window.wakeHost.report({ kind: 'failed', error: e instanceof Error ? e.message : String(e) }))
