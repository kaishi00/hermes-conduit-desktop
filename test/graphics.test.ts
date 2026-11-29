import { describe, expect, it } from 'vitest'
import { countsAsGpuFailure, GPU_LOOP_WINDOW_MS, gpuFailuresWith, gpuInLoop, graphicsState, storedGraphicsChoice } from '../src/shared/graphics'

describe('graphics acceleration (desktop#816)', () => {
  it('counts a GPU process that crashed or failed to launch, not a clean exit, a quit or another process', () => {
    expect(countsAsGpuFailure({ type: 'GPU', reason: 'crashed' }, false)).toBe(true)
    expect(countsAsGpuFailure({ type: 'GPU', reason: 'launch-failed' }, false)).toBe(true)
    expect(countsAsGpuFailure({ type: 'GPU', reason: 'clean-exit' }, false)).toBe(false)
    expect(countsAsGpuFailure({ type: 'GPU', reason: 'crashed' }, true)).toBe(false)
    expect(countsAsGpuFailure({ type: 'Utility', reason: 'crashed' }, false)).toBe(false)
  })

  it('finds a loop in three failures within a minute, not in failures spread out', () => {
    let failures: number[] = []
    for (const at of [0, 10_000, 20_000]) failures = gpuFailuresWith(failures, at)
    expect(gpuInLoop(failures)).toBe(true)

    let spread: number[] = []
    for (const at of [0, GPU_LOOP_WINDOW_MS, 2 * GPU_LOOP_WINDOW_MS]) spread = gpuFailuresWith(spread, at)
    expect(gpuInLoop(spread)).toBe(false)
  })

  it('reads the stored choice, on unless turned off', () => {
    expect(storedGraphicsChoice(undefined)).toBe('on')
    expect(storedGraphicsChoice('off')).toBe('off')
    expect(storedGraphicsChoice('auto-off')).toBe('auto-off')
    expect(storedGraphicsChoice(true)).toBe('on')
  })

  it('says when the switch waits for a restart, and when Conduit turned it off', () => {
    expect(graphicsState('on', true)).toEqual({ on: true, turnedOffByConduit: false, restartNeeded: false })
    expect(graphicsState('auto-off', true)).toEqual({ on: false, turnedOffByConduit: true, restartNeeded: true })
    expect(graphicsState('off', false)).toEqual({ on: false, turnedOffByConduit: false, restartNeeded: false })
    expect(graphicsState('on', false)).toEqual({ on: true, turnedOffByConduit: false, restartNeeded: true })
  })
})
