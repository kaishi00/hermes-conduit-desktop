import { describe, expect, it } from 'vitest'
import { fromHistory, withKeptDetails, type ToolItem } from '../src/renderer/src/state/transcript'
import { toolItemTitle as stepTitleOf } from '../src/renderer/src/state/liveDoing'

describe("an older gateway's tool title after a re-read (desktop#844)", () => {
  it('keeps the tool_name a nameless history row gives', () => {
    const items = fromHistory([{ role: 'tool', tool_call_id: 'c1', name: '', tool_name: 'terminal', content: 'ok' } as never])
    const tool = items.find(item => item.kind === 'tool') as ToolItem
    expect(tool.legacyTitleName).toBe('terminal')
    expect(stepTitleOf(tool)).not.toBe(stepTitleOf({ ...tool, legacyTitleName: undefined }))
    const named = fromHistory([{ role: 'tool', tool_call_id: 'c2', name: 'terminal', tool_name: 'terminal', content: 'ok' } as never])
    expect((named.find(item => item.kind === 'tool') as ToolItem).legacyTitleName).toBeUndefined()
  })

  it('carries the live title through the kept copy', () => {
    const kept = {
      items: [{ kind: 'tool' as const, key: 'k', toolId: 'c1', name: 'tool', legacyTitleName: 'terminal', status: 'done' as const, args: '{}', result: 'ok' }],
      running: false
    }
    const fresh = { items: [{ kind: 'tool' as const, key: 'k', toolId: 'c1', name: 'tool', status: 'done' as const }], running: false }
    expect((withKeptDetails(fresh, kept).items[0] as ToolItem).legacyTitleName).toBe('terminal')
  })
})
