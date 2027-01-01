import { videoDataFrame } from '../src/renderer/src/state/localLive'
import { audioAppend } from '../src/renderer/src/state/grokLive'
import { describe, expect, it } from 'vitest'
import {
  AUDIO_BACKLOG_BYTES,
  LiveUplink,
  MICROPHONE_RECOVERY_MS,
  STALLED_AUDIO_MS,
  STALLED_BYTES,
  isAudioFrame,
  liveSendDecision
} from '../src/main/liveBacklog'

const grokAudio = JSON.stringify({ type: 'input_audio_buffer.append', audio: 'AAAA' })
const geminiAudio = JSON.stringify({ realtimeInput: { audio: { mimeType: 'audio/pcm;rate=16000', data: 'AAAA' } } })
const turn = JSON.stringify({ type: 'conversation.item.create', item: { type: 'message' } })

/** 20 ms of Local Live's microphone at 24 kHz (1,280 base64 characters), and one second of its camera. */
const liveAudio = JSON.stringify(audioAppend(new Float32Array(480)))
const liveVideo = JSON.stringify(videoDataFrame('A'.repeat(253_336), 'camera', false))

/** A synthetic socket that drains `drainBytesPerSec` while Local Live sends audio every 20 ms and video every second. */
function replayDrainingLink(uplink: LiveUplink, drainBytesPerSec: number, seconds: number) {
  let buffered = 0
  let last = 0
  let nextAudio = 0
  let nextVideo = 0
  let audioAdmitted = 0
  let videoAdmitted = 0
  let stalledAt: number | null = null
  for (let now = 0; now <= seconds * 1000 && stalledAt === null; now += 10) {
    buffered = Math.max(0, buffered - (drainBytesPerSec * (now - last)) / 1000)
    last = now
    const due: Array<['audio' | 'video', string]> = []
    if (now === nextAudio) { due.push(['audio', liveAudio]); nextAudio += 20 }
    if (now === nextVideo) { due.push(['video', liveVideo]); nextVideo += 1000 }
    for (const [kind, frame] of due) {
      const decision = uplink.decide(buffered, frame, now)
      if (decision === 'stalled') { stalledAt = now; break }
      if (decision === 'send') {
        buffered += frame.length
        if (kind === 'audio') audioAdmitted++
        else videoAdmitted++
      }
    }
  }
  return { audioAdmitted, videoAdmitted, stalledAt }
}

describe('live-call sends on a slow connection', () => {
  it('knows every live mode’s microphone frames', () => {
    expect(isAudioFrame(grokAudio)).toBe(true)
    expect(isAudioFrame(geminiAudio)).toBe(true)
    expect(isAudioFrame(turn)).toBe(false)
    expect(isAudioFrame(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }))).toBe(false)
  })

  it('drops audio past about two seconds held, and keeps sending it while the socket keeps up', () => {
    expect(liveSendDecision(0, grokAudio)).toBe('send')
    expect(liveSendDecision(AUDIO_BACKLOG_BYTES, geminiAudio)).toBe('send')
    expect(liveSendDecision(AUDIO_BACKLOG_BYTES + 1, grokAudio)).toBe('drop')
  })

  it('never drops a turn, a tool answer or a picture: one that finds the socket stopped ends it', () => {
    expect(liveSendDecision(AUDIO_BACKLOG_BYTES + 1, turn)).toBe('send')
    expect(liveSendDecision(STALLED_BYTES, turn)).toBe('send')
    expect(liveSendDecision(STALLED_BYTES + 1, turn)).toBe('stalled')
    expect(liveSendDecision(STALLED_BYTES + 1, new Uint8Array(4))).toBe('stalled')
  })

  it('gives up on a socket that lets nothing go while the microphone is dropped', () => {
    const held = AUDIO_BACKLOG_BYTES + 1
    const uplink = new LiveUplink()
    expect(uplink.decide(held, grokAudio, 0)).toBe('drop')
    expect(uplink.decide(held, grokAudio, STALLED_AUDIO_MS - 1)).toBe('drop')
    expect(uplink.decide(held, grokAudio, STALLED_AUDIO_MS)).toBe('stalled')
  })

  it('keeps a slow socket that still sends, and gives a big frame its own time', () => {
    const uplink = new LiveUplink()
    // It let some go at 4 s, so the run starts over.
    expect(uplink.decide(AUDIO_BACKLOG_BYTES + 900, geminiAudio, 0)).toBe('drop')
    expect(uplink.decide(AUDIO_BACKLOG_BYTES + 100, geminiAudio, 4_000)).toBe('drop')
    expect(uplink.decide(AUDIO_BACKLOG_BYTES + 100, geminiAudio, 6_000)).toBe('drop')
    // A picture joined the queue.
    expect(uplink.decide(AUDIO_BACKLOG_BYTES + 100, turn, 8_000)).toBe('send')
    expect(uplink.decide(AUDIO_BACKLOG_BYTES + 500, geminiAudio, 9_500)).toBe('drop')
    expect(uplink.decide(AUDIO_BACKLOG_BYTES + 500, geminiAudio, 12_000)).toBe('drop')
    // Caught up: audio goes out again.
    expect(uplink.decide(0, geminiAudio, 14_000)).toBe('send')
  })

  it('does not restart the dropped microphone deadline for every live video frame', () => {
    const uplink = new LiveUplink()
    const video = JSON.stringify(videoDataFrame('A'.repeat(253_336), 'camera', false))
    const mic = JSON.stringify(audioAppend(new Float32Array(1024)))
    expect(uplink.decide(0, video, 0)).toBe('send')
    let held = video.length
    for (let ms = 0; ms < STALLED_AUDIO_MS; ms += 1000) {
      expect(uplink.decide(held, mic, ms)).toBe('drop')
      if (uplink.decide(held, video, ms + 900) === 'send') held += video.length
    }
    expect(uplink.decide(held, mic, STALLED_AUDIO_MS)).toBe('stalled')
    expect(new LiveUplink().decide(0, mic, STALLED_AUDIO_MS)).toBe('send')
  })

  it('protects pinned pictures and resumes live video once the microphone has recovered', () => {
    const uplink = new LiveUplink()
    const video = JSON.stringify(videoDataFrame('AAAA', 'screen', false))
    const pinned = JSON.stringify(videoDataFrame('AAAA', 'screen', true))
    const held = AUDIO_BACKLOG_BYTES + 500
    expect(uplink.decide(held, video, 0)).toBe('send') // no microphone
    expect(uplink.decide(held, grokAudio, 100)).toBe('drop')
    expect(uplink.decide(held, video, 1000)).toBe('drop')
    expect(uplink.decide(held, pinned, 1050)).toBe('send')
    expect(uplink.decide(held, grokAudio, 1100)).toBe('drop') // silence on mute
    expect(uplink.decide(held, video, 2500)).toBe('drop') // 1.4 s without a drop is not recovery
    expect(uplink.decide(held, pinned, 2600)).toBe('send')
    expect(uplink.decide(held, grokAudio, 3000)).toBe('drop')
    expect(uplink.decide(held - 100, grokAudio, 6000)).toBe('drop')
    expect(uplink.decide(held - 100, grokAudio, 8100)).toBe('drop')
    // The socket drained completely, but the microphone dropped 100 ms ago.
    expect(uplink.decide(0, video, 8200)).toBe('drop')
    expect(uplink.decide(0, grokAudio, 8300)).toBe('send')
    expect(uplink.decide(0, video, 8100 + MICROPHONE_RECOVERY_MS - 1)).toBe('drop')
    expect(uplink.decide(0, video, 8100 + MICROPHONE_RECOVERY_MS)).toBe('send')
  })

  it('resumes live video after a single silence frame on mute once the recovery window passes', () => {
    const uplink = new LiveUplink()
    const held = AUDIO_BACKLOG_BYTES + 500
    expect(uplink.decide(held, grokAudio, 0)).toBe('drop') // the single silence frame mute sends
    for (let ms = 1000; ms < 5_000; ms += 1000) expect(uplink.decide(held, liveVideo, ms)).toBe('drop')
    expect(uplink.decide(held, liveVideo, 5_000)).toBe('send')
  })

  it('keeps replaceable video out while a narrow draining link keeps dropping the microphone', () => {
    // The issue's replay: 1,280 base64 audio characters every 20 ms, 253,336 base64
    // video characters per second, drained at 54,000 bytes/s for 180 s. The link is
    // too narrow for both streams: video must yield so speech gets what fits.
    const replay = replayDrainingLink(new LiveUplink(), 54_000, 180)
    expect(replay.stalledAt).toBeNull()
    expect(replay.videoAdmitted).toBeLessThanOrEqual(1)
    expect(replay.audioAdmitted).toBeGreaterThan(7_000)
  })

  it('sends every audio and video frame on a healthy link', () => {
    const replay = replayDrainingLink(new LiveUplink(), 10_000_000, 20)
    expect(replay.stalledAt).toBeNull()
    expect(replay.audioAdmitted).toBe(1001)
    expect(replay.videoAdmitted).toBe(21)
  })
})
