import { describe, expect, it } from 'vitest'
import { approvalModeIn, approvalsOff, yoloMark, yoloOn } from '../src/renderer/src/state/approvalMode'

describe("the profile's approval mode holding YOLO on (issue 1061)", () => {
  it('reads off from the config, YAML false included', () => {
    expect(approvalModeIn({ approvals: { mode: 'off' } })).toBe('off')
    expect(approvalModeIn({ approvals: { mode: false } })).toBe('off')
    expect(approvalModeIn({ approvals: { mode: 'smart' } })).toBe('smart')
    expect(approvalModeIn({})).toBeUndefined()
  })

  it("is YOLO for the chat whatever its own switch says, and leaves out Turn off", () => {
    expect(approvalsOff(' OFF ')).toBe(true)
    expect(yoloOn({ yolo: false, approvalMode: 'off' })).toBe(true)
    expect(yoloOn({ yolo: false, approvalMode: 'manual' })).toBe(false)
    const turnOff = () => undefined
    expect(yoloMark({ yolo: true, approvalMode: 'manual' }, turnOff)).toEqual({ held: false, onTurnOff: turnOff })
    expect(yoloMark({ yolo: true, approvalMode: 'off' }, turnOff)).toEqual({ held: true, onTurnOff: undefined })
    expect(yoloMark({ yolo: false }, turnOff)).toBeUndefined()
  })
})
