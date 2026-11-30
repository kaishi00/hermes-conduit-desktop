import { beforeEach, describe, expect, it, vi } from 'vitest'

// The watch as the app wires it (main/graphics.ts), with Electron and the settings file stood in.
const listeners = new Map<string, (...args: unknown[]) => void>()
const disableHardwareAcceleration = vi.fn()
vi.mock('electron', () => ({
  app: {
    on: (name: string, listener: (...args: unknown[]) => void) => listeners.set(name, listener),
    disableHardwareAcceleration,
    relaunch: vi.fn(),
    quit: vi.fn(),
    exit: vi.fn()
  }
}))
const settings = { choice: 'on' as 'on' | 'off' | 'auto-off', saves: 0, saveWorks: false }
vi.mock('../src/main/settings', () => ({
  graphicsChoice: () => settings.choice,
  chooseGraphics: (choice: 'on' | 'off' | 'auto-off') => {
    settings.saves++
    if (settings.saveWorks) settings.choice = choice
    return settings.saveWorks
  }
}))

const crash = { type: 'GPU', reason: 'crashed', exitCode: 1 }

async function launch(platform: string) {
  vi.resetModules()
  listeners.clear()
  Object.defineProperty(process, 'platform', { value: platform, configurable: true })
  const graphics = await import('../src/main/graphics')
  graphics.applyGraphicsChoice()
  const changes = vi.fn()
  graphics.watchGraphics(changes)
  const gone = () => listeners.get('child-process-gone')!({}, crash)
  return { graphics, changes, gone }
}

describe('the GPU loop watch as the app runs it (desktop#821)', () => {
  const platform = process.platform
  beforeEach(() => {
    Object.assign(settings, { choice: 'on', saves: 0, saveWorks: false })
    return () => Object.defineProperty(process, 'platform', { value: platform, configurable: true })
  })

  it('tries the save again on a later loop after a fall-back whose save failed', async () => {
    const { graphics, changes, gone } = await launch('win32')
    for (let i = 0; i < 3; i++) gone()
    expect(settings.saves).toBe(1)
    expect(changes).toHaveBeenCalledTimes(1)
    expect(graphics.currentGraphics().restartNeeded).toBe(true)

    settings.saveWorks = true
    for (let i = 0; i < 3; i++) gone()
    expect(settings.saves).toBe(2)
    expect(settings.choice).toBe('auto-off')
    // Already in software: the switch's state changed once.
    expect(changes).toHaveBeenCalledTimes(1)
  })

  it('stops watching once the user saves a choice after a failed fall-back save', async () => {
    const { graphics, gone } = await launch('win32')
    for (let i = 0; i < 3; i++) gone()
    expect(settings.saves).toBe(1)

    settings.saveWorks = true
    graphics.setGraphics(false)
    expect(settings.choice).toBe('off')
    const saves = settings.saves
    for (let i = 0; i < 5; i++) gone()
    expect(settings.saves).toBe(saves)
    expect(settings.choice).toBe('off')
  })

  it("leaves a launch the user started in software alone, however its GPU process ends", async () => {
    settings.choice = 'off'
    settings.saveWorks = true
    const { changes, gone } = await launch('linux')
    for (let i = 0; i < 5; i++) gone()
    expect(settings.saves).toBe(0)
    expect(settings.choice).toBe('off')
    expect(changes).not.toHaveBeenCalled()
  })
})
