import { describe, expect, it, vi } from 'vitest'
import { measurePickerChip } from '../src/renderer/src/state/quickAskPicker'

/** A window whose only part in the picker is its height and its resize event. */
const fakeWindow = (innerHeight: number) => {
  const listeners = new Set<() => void>()
  const win = {
    innerHeight,
    addEventListener: (_type: 'resize', listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: 'resize', listener: () => void) => listeners.delete(listener),
    /** The window resized, to `height` when one is given. */
    resize: (height?: number) => {
      if (height !== undefined) win.innerHeight = height
      ;[...listeners].forEach(listener => listener())
    },
    listening: () => listeners.size
  }
  return win
}

const actions = () => ({ ready: () => true, measure: vi.fn(), drop: vi.fn() })

describe("Quick Ask's project picker measures the chip once the window can hold its menu", () => {
  it('measures at once only at the reply’s height, and waits for the growth below it', () => {
    const full = fakeWindow(460)
    const first = actions()
    measurePickerChip(full, first)
    expect(first.measure).toHaveBeenCalledTimes(1)
    expect(full.listening()).toBe(0)

    // Grown by staged files to 380, the window still grows for the menu: measuring now would put
    // the menu a growth too low (issue 1099).
    const grown = fakeWindow(380)
    const second = actions()
    measurePickerChip(grown, second)
    expect(second.measure).not.toHaveBeenCalled()
    // A resize that leaves it below the reply's height is some other change: the growth is to come.
    grown.resize(360)
    expect(second.measure).not.toHaveBeenCalled()
    expect(grown.listening()).toBe(1)
    grown.resize(460)
    expect(second.measure).toHaveBeenCalledTimes(1)
    expect(grown.listening()).toBe(0)
  })

  it('closes the picker when the window is gone first, and a cancel drops a waiting measure', () => {
    const win = fakeWindow(300)
    const gone = { ready: () => false, measure: vi.fn(), drop: vi.fn() }
    measurePickerChip(win, gone)
    win.resize(460)
    expect(gone.measure).not.toHaveBeenCalled()
    expect(gone.drop).toHaveBeenCalledTimes(1)

    const other = fakeWindow(300)
    const cancelled = actions()
    const cancel = measurePickerChip(other, cancelled)
    cancel()
    other.resize(460)
    expect(cancelled.measure).not.toHaveBeenCalled()
    expect(other.listening()).toBe(0)
  })

  it('measures anyway after the wait, for a growth that never comes', () => {
    vi.useFakeTimers()
    try {
      const win = fakeWindow(300)
      const late = actions()
      measurePickerChip(win, late, 50)
      vi.advanceTimersByTime(50)
      expect(late.measure).toHaveBeenCalledTimes(1)
      expect(win.listening()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
})
