import { describe, expect, it } from 'vitest'
import { fitScale } from '../src/renderer/src/state/fitText'

describe('fitScale (issue 4023)', () => {
  it('leaves text that fits at its size', () => {
    expect(fitScale(60, 60, 0.7)).toBe(1)
    expect(fitScale(60, 40, 0.7)).toBe(1)
    expect(fitScale(0, 80, 0.7)).toBe(1)
  })
  it('shrinks a word wider than its box to fit, rounding down', () => {
    expect(fitScale(60, 75, 0.7)).toBe(0.8)
    expect(fitScale(60, 66, 0.7)).toBe(0.9)
  })
  it('stops at its least size', () => {
    expect(fitScale(30, 100, 0.7)).toBe(0.7)
  })
})
