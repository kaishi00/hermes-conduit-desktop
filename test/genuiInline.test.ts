import { describe, expect, it } from 'vitest'
import { genuiInlineBounds, genuiInlineHeight } from '../src/shared/genuiInline'
const windowSize = { width: 1000, height: 800 }
const slot = { rect: { x: 118.2, y: 143.2, width: 559.6, height: 259.6 }, clip: { x: 100, y: 60, width: 800, height: 650 }, viewport: { x: 0, y: 0, ...windowSize } }
describe('GenUI inline native bounds', () => {
  it('rounds inward at unit zoom', () => expect(genuiInlineBounds(slot, 1, windowSize)).toEqual({ x: 119, y: 144, width: 558, height: 258 }))
  it('converts CSS pixels with actual owner zoom', () => expect(genuiInlineBounds(slot, 1.25, windowSize)).toEqual({ x: 148, y: 179, width: 699, height: 324 }))
  it('refuses null and nonfinite inputs', () => { expect(genuiInlineBounds(null, 1, windowSize)).toBeNull(); expect(genuiInlineBounds({ ...slot, rect: { ...slot.rect, x: NaN } }, 1, windowSize)).toBeNull() })
  it('rejects partial clipping and negative coordinates', () => { expect(genuiInlineBounds({ ...slot, clip: { ...slot.clip, y: 150 } }, 1, windowSize)).toBeNull(); expect(genuiInlineBounds({ ...slot, rect: { ...slot.rect, x: -1 } }, 1, windowSize)).toBeNull() })
  it('rejects bounds beyond the actual window', () => expect(genuiInlineBounds(slot, 1.25, { width: 500, height: 800 })).toBeNull())
  it('bounds size, scale and minimum visible width', () => { expect(genuiInlineBounds({ ...slot, rect: { ...slot.rect, height: 700 } }, 1, windowSize)).toBeNull(); expect(genuiInlineBounds(slot, Infinity, windowSize)).toBeNull(); expect(genuiInlineBounds({ ...slot, rect: { ...slot.rect, width: 10 } }, 1, windowSize)).toBeNull() })
  it('bounds untrusted height observations', () => { expect(genuiInlineHeight(240.08)).toBe(241); expect(genuiInlineHeight(1)).toBe(120); expect(genuiInlineHeight(1000000)).toBe(640); expect(genuiInlineHeight(Infinity)).toBeNull(); expect(genuiInlineHeight('240')).toBeNull() })
})
