import { describe, expect, it } from 'vitest'
import { soundsIn } from '../src/shared/studio'

const cut = { fps: 30, frames: 300, starts: [0, 100, 200], items: ['a', 'b', 'c'].map(id => ({ id, hash: id, version: 1, in: 0, out: 100, xfadeIn: 0 })) }

describe('the sound lane', () => {
  it('places each sound on the frames the Cut plays it: a scene sound with its scene, the rest from the start', () => {
    const got = soundsIn({ audio: [{ id: 'room', file: 'room.wav' }, { id: 'door', file: 'door.wav', scene: 'b', at: 0.5, in: 1, out: 2 }] }, cut, f => (f === 'room.wav' ? 4 : 9))
    expect(got).toEqual([
      { i: 0, id: 'room', file: 'room.wav', from: 0, to: 120 },
      { i: 1, id: 'door', file: 'door.wav', from: 115, to: 145 }
    ])
  })

  it('stops a sound at the Cut\'s end, runs one of unknown length to it, and leaves out one whose scene is not in the Cut', () => {
    const got = soundsIn({ audio: [{ file: 'long.wav', at: 8 }, { file: 'new.wav' }, { file: 'gone.wav', scene: 'z' }, { file: 'late.wav', at: 20 }] }, cut, f => (f === 'long.wav' ? 60 : null))
    expect(got).toEqual([
      { i: 0, file: 'long.wav', from: 240, to: 300 },
      { i: 1, file: 'new.wav', from: 0, to: 300 }
    ])
  })

  it('counts at the rate the Cut was assembled at', () => {
    const got = soundsIn({ audio: [{ file: 'hit.wav', scene: 'c', at: 1 }] }, { ...cut, fps: 24 }, () => 0.5)
    expect(got).toEqual([{ i: 0, file: 'hit.wav', from: 224, to: 236 }])
  })
})
