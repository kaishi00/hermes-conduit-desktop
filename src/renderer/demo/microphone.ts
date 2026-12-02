/**
 * The demo's microphone: nobody is asked for theirs. A call gets a made-up
 * voice instead, a short hum that the call's level bars and pause detection
 * hear as someone talking, while the pretend Hermes transcribes it as the
 * next line of a scripted call (scripts.ts, CALL_LINES). Once the lines run
 * out, the microphone stays quiet and the call just listens.
 */
export function installPretendMicrophone(hasNextLine: () => boolean): void {
  const media = navigator.mediaDevices ?? ({} as MediaDevices)
  if (!navigator.mediaDevices) Object.defineProperty(navigator, 'mediaDevices', { value: media, configurable: true })
  media.getUserMedia = async () => {
    const Context = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Context) throw new DOMException('No microphone', 'NotFoundError')
    const context = new Context()
    const voice = context.createOscillator()
    voice.type = 'sawtooth'
    voice.frequency.value = 170
    // A wobble in pitch and loudness, so it moves like speech in the level bars.
    const wobble = context.createOscillator()
    wobble.frequency.value = 5
    const wobbleDepth = context.createGain()
    wobbleDepth.gain.value = 40
    wobble.connect(wobbleDepth).connect(voice.frequency)
    const level = context.createGain()
    const at = context.currentTime
    level.gain.setValueAtTime(0, at)
    if (hasNextLine()) {
      level.gain.setValueAtTime(0, at + 0.5)
      level.gain.linearRampToValueAtTime(0.6, at + 0.6)
      level.gain.setValueAtTime(0.6, at + 2.2)
      level.gain.linearRampToValueAtTime(0, at + 2.3)
    }
    const out = context.createMediaStreamDestination()
    voice.connect(level).connect(out)
    voice.start()
    wobble.start()
    const stream = out.stream
    for (const track of stream.getAudioTracks()) {
      const stop = track.stop.bind(track)
      track.stop = () => {
        stop()
        void context.close().catch(() => {})
      }
    }
    return stream
  }
}
