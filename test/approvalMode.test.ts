import { describe, expect, it } from 'vitest'
import { approvalModeIn, approvalsOff, yoloMark, yoloOn } from '../src/renderer/src/state/approvalMode'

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
    expect(yoloMark({ yolo: true, approvalMode: 'manual' })).toEqual({ held: false })
    expect(yoloMark({ yolo: false, approvalMode: 'off' })).toEqual({ held: true })
    expect(yoloMark({ yolo: false })).toBeUndefined()
  })
})
