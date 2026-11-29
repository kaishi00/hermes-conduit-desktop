/**
 * Graphics acceleration (desktop#816). Chromium draws the window in a GPU
 * process; when that process keeps stopping (a Wayland compositor on Linux
 * maximizing the window, a driver it can't use), Chromium relaunches it a
 * few times and then ends the whole app ("GPU process isn't usable.
 * Goodbye."). Conduit watches for that run of failures, turns acceleration
 * off for the next launches, and on Linux, where the app would otherwise
 * end, restarts into it at once. Settings › Graphics turns it back on.
 */

/** GPU process failures this close together are a loop Chromium won't come out of. */
export const GPU_LOOP_COUNT = 3
export const GPU_LOOP_WINDOW_MS = 60_000

/** on: the default. off: the user's choice. auto-off: Conduit's, after the GPU process kept stopping. */
export type GraphicsChoice = 'on' | 'off' | 'auto-off'

export interface GraphicsState {
  on: boolean
  /** Turned off by Conduit rather than the user. */
  turnedOffByConduit: boolean
  /** The switch differs from what this launch runs with, until Conduit restarts. */
  restartNeeded: boolean
}

export function storedGraphicsChoice(stored: unknown): GraphicsChoice {
  return stored === 'off' || stored === 'auto-off' ? stored : 'on'
}

/** A GPU process that ended other than at a quit or cleanly: a crash or a launch that failed. */
export function countsAsGpuFailure(end: { type: string; reason: string }, quitting: boolean): boolean {
  return end.type === 'GPU' && !quitting && end.reason !== 'clean-exit'
}

/** The failures kept for the loop check: those inside the window, `now` added. */
export function gpuFailuresWith(failures: readonly number[], now: number): number[] {
  return [...failures.filter(at => now - at < GPU_LOOP_WINDOW_MS), now]
}

export function gpuInLoop(failures: readonly number[]): boolean {
  return failures.length >= GPU_LOOP_COUNT
}

export function graphicsState(choice: GraphicsChoice, runningAccelerated: boolean): GraphicsState {
  return { on: choice === 'on', turnedOffByConduit: choice === 'auto-off', restartNeeded: (choice === 'on') !== runningAccelerated }
}
