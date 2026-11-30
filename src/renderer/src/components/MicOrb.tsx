import { useEffect, useRef } from 'react'
import { CallOrb } from './CallOrb'
import type { CallOrbPhase } from '../state/liquidOrb'

/**
 * A live call's orb (CallOrb), which swells with the microphone's level
 * while the call listens, so you can see it hears you. Its own analyser,
 * read each frame into the orb without drawing anything again through React.
 */
export function MicOrb({ stream, phase, muted }: { stream: MediaStream | null; phase: CallOrbPhase; muted: boolean }) {
  const level = useRef(0)
  const active = phase === 'listening' && !muted
  useEffect(() => {
    level.current = 0
    if (!stream || !active || !stream.getAudioTracks().some(track => track.readyState === 'live')) return
    let context: AudioContext
    try {
      context = new AudioContext()
    } catch {
      // No audio context (the browser's limit, a policy): the orb just doesn't swell.
      return
    }
    const analyser = context.createAnalyser()
    analyser.fftSize = 512
    const source = context.createMediaStreamSource(stream)
    source.connect(analyser)
    const samples = new Uint8Array(analyser.fftSize)
    let frame = 0
    const meter = () => {
      analyser.getByteTimeDomainData(samples)
      let peak = 0
      for (const sample of samples) peak = Math.max(peak, Math.abs(sample - 128) / 128)
      level.current = Math.max(peak, level.current * 0.85)
      frame = requestAnimationFrame(meter)
    }
    frame = requestAnimationFrame(meter)
    return () => {
      cancelAnimationFrame(frame)
      source.disconnect()
      void context.close().catch(() => undefined)
      level.current = 0
    }
  }, [stream, active])
  return <CallOrb phase={phase} muted={muted} level={level} />
}
