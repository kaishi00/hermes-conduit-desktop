import { describe, expect, it, vi } from 'vitest'
import { Attention, type AttentionWindow } from '../src/main/attention'

function win(state: Partial<{ destroyed: boolean; visible: boolean; minimized: boolean }> = {}) {
  const s = { destroyed: false, visible: true, minimized: false, ...state }
  return {
    s,
    isDestroyed: () => s.destroyed,
    isVisible: () => s.visible,
    isMinimized: () => s.minimized,
    flashFrame: vi.fn<(flag: boolean) => void>()
  } satisfies AttentionWindow & { s: typeof s }
}
type Win = ReturnType<typeof win>

function setup(opts: { focused?: boolean; main?: Win | null; appWide?: boolean } = {}) {
  const state = { focused: opts.focused ?? false }
  const main = opts.main === undefined ? win() : opts.main
  const attention = new Attention<Win>(() => state.focused, () => main, opts.appWide ?? false)
  return { attention, main, state }
}

describe('Attention', () => {
  it('flashes the window whose page notified while no Conduit window is in front', () => {
    const { attention, main } = setup()
    const chat = win()
    attention.ask(chat)
    expect(chat.flashFrame).toHaveBeenCalledWith(true)
    expect(main!.flashFrame).not.toHaveBeenCalled()
  })

  it('asks for nothing while a Conduit window has the focus', () => {
    const { attention, main } = setup({ focused: true })
    attention.ask(main)
    expect(main!.flashFrame).not.toHaveBeenCalled()
  })

  it('flashes a minimized window, which keeps its taskbar button', () => {
    const { attention } = setup()
    const chat = win({ visible: false, minimized: true })
    attention.ask(chat)
    expect(chat.flashFrame).toHaveBeenCalledWith(true)
  })

  it("falls back to the main window when the notifying window is hidden or isn't known", () => {
    const { attention, main } = setup()
    attention.ask(win({ visible: false }))
    attention.ask(null)
    expect(main!.flashFrame).toHaveBeenCalledTimes(2)
  })

  it('asks for nothing off the Mac when no window that could show it is around', () => {
    const { attention, main } = setup({ main: win({ visible: false }) })
    const chat = win({ visible: false })
    attention.ask(chat)
    expect(chat.flashFrame).not.toHaveBeenCalled()
    expect(main!.flashFrame).not.toHaveBeenCalled()
  })

  it("still bounces on the Mac from a hidden window, the Dock's bounce being the app's", () => {
    const { attention, main } = setup({ main: win({ visible: false }), appWide: true })
    attention.ask(null)
    expect(main!.flashFrame).toHaveBeenCalledWith(true)
  })

  it('stops every flashing window once Conduit comes forward, and only those', () => {
    const { attention, main } = setup()
    const chat = win()
    const gone = win()
    const quiet = win()
    attention.ask(chat)
    attention.ask(main)
    attention.ask(gone)
    gone.s.destroyed = true
    attention.clear()
    expect(chat.flashFrame).toHaveBeenLastCalledWith(false)
    expect(main!.flashFrame).toHaveBeenLastCalledWith(false)
    expect(gone.flashFrame).toHaveBeenCalledTimes(1)
    expect(quiet.flashFrame).not.toHaveBeenCalled()
    // Nothing left to stop the next time.
    attention.clear()
    expect(chat.flashFrame).toHaveBeenCalledTimes(2)
  })
})
