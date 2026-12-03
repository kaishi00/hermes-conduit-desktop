import { describe, expect, it } from 'vitest'
import { APPROVAL_ICONS, approvalMark, approvalModeIn, approvalModeOf, approvalsOff, yoloOn } from '../src/renderer/src/state/approvalMode'

describe("the profile's approval mode holding YOLO on (issue 1061)", () => {
  it('reads off from the config, YAML false included', () => {
    expect(approvalModeIn({ approvals: { mode: 'off' } })).toBe('off')
    expect(approvalModeIn({ approvals: { mode: false } })).toBe('off')
    expect(approvalModeIn({ approvals: { mode: 'smart' } })).toBe('smart')
    expect(approvalModeIn({})).toBeUndefined()
  })

  it("is YOLO for the chat whatever its own switch says, and says when the profile holds it", () => {
    expect(approvalsOff(' OFF ')).toBe(true)
    expect(yoloOn({ yolo: false, approvalMode: 'off' })).toBe(true)
    expect(yoloOn({ yolo: false, approvalMode: 'manual' })).toBe(false)
    expect(approvalMark({ yolo: true, approvalMode: 'manual' })).toEqual({ mode: 'off', held: false })
    expect(approvalMark({ yolo: false, approvalMode: 'off' })).toEqual({ mode: 'off', held: true })
    expect(approvalMark({ yolo: true })).toEqual({ mode: 'off', held: false })
    expect(approvalMark({ yolo: false })).toBeUndefined()
  })
})

describe("Hermes' approval modes on the model chip (hermes-conduit PHONE_PR)", () => {
  it('reads the modes Hermes has, and none from an older Hermes', () => {
    expect(approvalModeOf(' Smart ')).toBe('smart')
    expect(approvalModeOf('manual')).toBe('manual')
    expect(approvalModeOf('on')).toBeUndefined()
    expect(approvalModeOf(undefined)).toBeUndefined()
  })

  it('marks each mode its own way', () => {
    expect(approvalMark({ yolo: false, approvalMode: 'manual' })).toEqual({ mode: 'manual', held: false })
    expect(approvalMark({ yolo: false, approvalMode: 'smart' })).toEqual({ mode: 'smart', held: false })
    expect(new Set(Object.values(APPROVAL_ICONS)).size).toBe(3)
  })
})
