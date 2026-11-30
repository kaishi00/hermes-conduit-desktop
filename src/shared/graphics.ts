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
  /** The switch's last change couldn't be saved (a read-only profile, a full disk), so it stays as it was. */
  saveFailed?: boolean
}

export function storedGraphicsChoice(stored: unknown): GraphicsChoice {
  return stored === 'off' || stored === 'auto-off' ? stored : 'on'
}

/**
 * A GPU process that ended other than at a quit or cleanly: a crash or a
 * launch that failed. Not one stopped with SIGTERM (exit 15), which the
 * system or the user sends, as the crash reports leave out too.
 */
export function countsAsGpuFailure(end: { type: string; reason: string; exitCode: number }, quitting: boolean): boolean {
  if (end.type !== 'GPU' || quitting || end.reason === 'clean-exit') return false
  return !(end.reason === 'killed' && end.exitCode === 15)
}

/** The failures kept for the loop check: those inside the window, `now` added. */
export function gpuFailuresWith(failures: readonly number[], now: number): number[] {
  return [...failures.filter(at => now - at < GPU_LOOP_WINDOW_MS), now]
}

export function gpuInLoop(failures: readonly number[]): boolean {
  return failures.length >= GPU_LOOP_COUNT
}

export type GpuLoopOutcome = 'nothing' | 'turned-off' | 'restart' | 'fell-back'

/**
 * What a GPU process ending leads to, once a launch: nothing; acceleration
 * turned off, this launch already drawing in software (Chromium's own
 * fallback on Windows and the Mac); or, on Linux, where Chromium would end
 * the app, a restart into software. When the choice couldn't be saved there's
 * no restart, so one can't come back to the same loop over and over: Windows
 * and the Mac still fall back for this launch ('fell-back'), and the watch
 * keeps watching, so a later loop tries the save again (desktop#821).
 */
export class GpuLoopWatch {
  private failures: number[] = []
  private handled = false

  constructor(
    private readonly platform: string,
    private readonly saveOff: () => boolean
  ) {}

  processGone(end: { type: string; reason: string; exitCode: number }, quitting: boolean, now: number): GpuLoopOutcome {
    if (this.handled || !countsAsGpuFailure(end, quitting)) return 'nothing'
    this.failures = gpuFailuresWith(this.failures, now)
    if (!gpuInLoop(this.failures)) return 'nothing'
    if (!this.saveOff()) {
      this.failures = []
      return this.platform === 'linux' ? 'nothing' : 'fell-back'
    }
    this.handled = true
    return this.platform === 'linux' ? 'restart' : 'turned-off'
  }
}

/** Whether this launch still draws with the graphics card after the watch's answer: any answer but nothing means software. */
export const acceleratedAfter = (outcome: GpuLoopOutcome): boolean => outcome === 'nothing'


export function graphicsState(choice: GraphicsChoice, runningAccelerated: boolean): GraphicsState {
  return { on: choice === 'on', turnedOffByConduit: choice === 'auto-off', restartNeeded: (choice === 'on') !== runningAccelerated }
}
