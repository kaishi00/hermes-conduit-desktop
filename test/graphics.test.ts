import { describe, expect, it } from 'vitest'
import { acceleratedAfter, countsAsGpuFailure, GPU_LOOP_WINDOW_MS, GpuLoopWatch, gpuFailuresWith, gpuInLoop, graphicsState, storedGraphicsChoice } from '../src/shared/graphics'

describe('graphics acceleration (desktop#816)', () => {
  it('counts a GPU process that crashed or failed to launch, not a clean exit, a quit, a SIGTERM or another process', () => {
    expect(countsAsGpuFailure({ type: 'GPU', reason: 'crashed', exitCode: 139 }, false)).toBe(true)
    expect(countsAsGpuFailure({ type: 'GPU', reason: 'launch-failed', exitCode: 1002 }, false)).toBe(true)
    expect(countsAsGpuFailure({ type: 'GPU', reason: 'killed', exitCode: 9 }, false)).toBe(true)
    expect(countsAsGpuFailure({ type: 'GPU', reason: 'killed', exitCode: 15 }, false)).toBe(false)
    expect(countsAsGpuFailure({ type: 'GPU', reason: 'clean-exit', exitCode: 0 }, false)).toBe(false)
    expect(countsAsGpuFailure({ type: 'GPU', reason: 'crashed', exitCode: 139 }, true)).toBe(false)
    expect(countsAsGpuFailure({ type: 'Utility', reason: 'crashed', exitCode: 139 }, false)).toBe(false)
  })

  const crash = { type: 'GPU', reason: 'crashed', exitCode: 139 }

  it('turns acceleration off on the third failure in a minute, restarting only on Linux, once', () => {
    let saves = 0
    const linux = new GpuLoopWatch('linux', () => (saves++, true))
    expect(linux.processGone(crash, false, 0)).toBe('nothing')
    expect(linux.processGone(crash, false, 1000)).toBe('nothing')
    expect(linux.processGone(crash, false, 2000)).toBe('restart')
    expect(linux.processGone(crash, false, 3000)).toBe('nothing')
    expect(saves).toBe(1)

    const windows = new GpuLoopWatch('win32', () => true)
    for (const at of [0, 1000]) windows.processGone(crash, false, at)
    expect(windows.processGone(crash, false, 2000)).toBe('turned-off')
  })

  it('does not restart when the choice could not be saved, nor count a quit or a clean exit', () => {
    const unsaved = new GpuLoopWatch('linux', () => false)
    for (const at of [0, 1000]) unsaved.processGone(crash, false, at)
    expect(unsaved.processGone(crash, false, 2000)).toBe('nothing')

    const quitting = new GpuLoopWatch('linux', () => true)
    for (const at of [0, 1000, 2000]) expect(quitting.processGone(crash, true, at)).toBe('nothing')
    for (const at of [3000, 4000, 5000]) expect(quitting.processGone({ type: 'GPU', reason: 'clean-exit', exitCode: 0 }, false, at)).toBe('nothing')
  })

  it('keeps watching after a save that failed, and says Windows and the Mac fell back anyway (desktop#821)', () => {
    let works = false
    const windows = new GpuLoopWatch('win32', () => works)
    for (const at of [0, 1000]) windows.processGone(crash, false, at)
    expect(windows.processGone(crash, false, 2000)).toBe('fell-back')
    works = true
    for (const at of [3000, 4000]) expect(windows.processGone(crash, false, at)).toBe('nothing')
    expect(windows.processGone(crash, false, 5000)).toBe('turned-off')
    expect(windows.processGone(crash, false, 6000)).toBe('nothing')
  })

  it('draws in software after any answer but nothing', () => {
    expect(acceleratedAfter('nothing')).toBe(true)
    for (const outcome of ['turned-off', 'restart', 'fell-back'] as const) expect(acceleratedAfter(outcome)).toBe(false)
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
