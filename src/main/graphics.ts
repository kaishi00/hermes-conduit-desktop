/**
 * Graphics acceleration (shared/graphics.ts, desktop#816): applied before the
 * app is ready, and turned off for the next launches when the GPU process
 * keeps stopping. On Linux Chromium ends the app after that, so Conduit
 * restarts into software drawing first; elsewhere Chromium falls back to it
 * on its own and the choice applies from the next launch.
 */
import { app } from 'electron'
import { countsAsGpuFailure, gpuFailuresWith, gpuInLoop, graphicsState, type GraphicsState } from '../shared/graphics'
import { chooseGraphics, graphicsChoice } from './settings'

let runningAccelerated = true

/** Before `ready`: a launch with acceleration off draws in software from the start. */
export function applyGraphicsChoice() {
  runningAccelerated = graphicsChoice() === 'on'
  if (!runningAccelerated) app.disableHardwareAcceleration()
}

export const currentGraphics = (): GraphicsState => graphicsState(graphicsChoice(), runningAccelerated)

export function setGraphics(on: boolean): GraphicsState {
  chooseGraphics(on ? 'on' : 'off')
  return currentGraphics()
}

/** Starts Conduit again; an AppImage starts from its file, since its mount goes away with this process. */
export function restartApp() {
  const appImage = process.env.APPIMAGE
  app.relaunch(appImage ? { execPath: appImage, args: process.argv.slice(1) } : undefined)
  app.quit()
  // A window that holds the quit up must not keep the restart from happening.
  setTimeout(() => app.exit(0), 3000).unref()
}

/** Watches the GPU process; `onChange` hears when Conduit turned acceleration off. */
export function watchGraphics(onChange: () => void) {
  let quitting = false
  let failures: number[] = []
  let handled = false
  app.on('before-quit', () => {
    quitting = true
  })
  app.on('child-process-gone', (_event, details) => {
    if (handled || !runningAccelerated || !countsAsGpuFailure(details, quitting)) return
    failures = gpuFailuresWith(failures, Date.now())
    if (!gpuInLoop(failures)) return
    handled = true
    // Saved first: if Chromium ends the app before the restart, the next launch still draws in software.
    chooseGraphics('auto-off')
    onChange()
    if (process.platform === 'linux') restartApp()
  })
}
