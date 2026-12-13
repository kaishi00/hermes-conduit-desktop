import { describe, expect, it, vi } from 'vitest'
import { withMentionNote } from '../src/renderer/src/state/botMentions'
import { queueFrom } from '../src/renderer/src/state/chatQueue'
import { applyQueuePlan, planQueueSlash } from '../src/renderer/src/state/queueSlash'

describe('/queue words on rows that carry a bot-mention note', () => {
  const roster = [{ name: 'Scout', tag: 'scout', profile: 'scout' }] as unknown as Parameters<typeof withMentionNote>[1]
  const noted = withMentionNote('@scout look at the logs', roster, 'default')
  const rows = queueFrom([{ admission_id: 'a', input_id: 'i', text: noted, status: 'queued', sequence: 1, controls: ['steer', 'replace'] }])!
  const run = (arg: string, edit = vi.fn(async () => {}), cancel = vi.fn(async () => {})) => {
    const plan = planQueueSlash(arg)
    if (plan.kind === 'enqueue') throw new Error('not a queue word')
    return applyQueuePlan(plan, { rows, cancel, edit })
  }

  it('lists and removes with the words the dock shows, not the note', async () => {
    expect(noted).not.toBe('@scout look at the logs')
    expect(await run('list')).toBe('Queued (1):\n1. @scout look at the logs')
    expect(await run('rm 1')).toBe('Removed queue item 1: @scout look at the logs')
  })

  it('reads the same words again as no change, and sends nothing', async () => {
    const edit = vi.fn(async () => {})
    expect(await run('edit 1 @scout look at the logs', edit)).toBe('Queue item 1 already says that.')
    expect(edit).not.toHaveBeenCalled()
  })
})
