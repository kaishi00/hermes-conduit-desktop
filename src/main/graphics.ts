/**
 * Graphics acceleration (shared/graphics.ts, desktop#816): applied before the
 * app is ready, and turned off for the next launches when the GPU process
 * keeps stopping. On Linux Chromium ends the app after that, so Conduit
 * restarts into software drawing first; elsewhere Chromium falls back to it
 * on its own and the choice applies from the next launch.
 */
import { app } from 'electron'
import { acceleratedAfter, GpuLoopWatch, graphicsState, type GraphicsState } from '../shared/graphics'
import { chooseGraphics, graphicsChoice } from './settings'

let runningAccelerated = true

/** Before `ready`: a launch with acceleration off draws in software from the start. */
export function applyGraphicsChoice() {
  runningAccelerated = graphicsChoice() === 'on'
  if (!runningAccelerated) app.disableHardwareAcceleration()
}

export const currentGraphics = (): GraphicsState => graphicsState(graphicsChoice(), runningAccelerated)

/** The switch's state after a change; one that couldn't be saved says so, and the switch stays as it was (desktop#821). */
export function setGraphics(on: boolean): GraphicsState {
  const saved = chooseGraphics(on ? 'on' : 'off')
  return saved ? currentGraphics() : { ...currentGraphics(), saveFailed: true }
}

/** Starts Conduit again; an AppImage starts from its file, since its mount goes away with this process. */
export function restartApp() {
  const appImage = process.env.APPIMAGE
  app.relaunch(appImage ? { execPath: appImage, args: process.argv.slice(1) } : undefined)
  app.quit()
  // A window that holds the quit up must not keep the restart from happening.
  setTimeout(() => app.exit(0), 3000).unref()
}

/**
 * Watches the GPU process from before `ready`, so a loop at startup counts
 * too; `onChange` hears when Conduit turned acceleration off.
 */
export function watchGraphics(onChange: () => void) {
  let quitting = false
  const watch = new GpuLoopWatch(process.platform, () => chooseGraphics('auto-off'))
  app.on('before-quit', () => {
    quitting = true
  })
  app.on('child-process-gone', (_event, details) => {
    if (!runningAccelerated) return
    const next = watch.processGone(details, quitting, Date.now())
    if (acceleratedAfter(next)) return
    // This launch draws in software from here: Chromium's fallback, or the restart.
    runningAccelerated = false
    onChange()
    if (next === 'restart') restartApp()
  })
}
