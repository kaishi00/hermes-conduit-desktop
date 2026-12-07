import { describe, expect, it } from 'vitest'
import { newCallId, saveBody } from '../src/renderer/src/state/voiceSave'

describe('saving a live call', () => {
  it("numbers the finished turns from 0 and keeps them with the call's chat", () => {
    const body = saveBody(
      'desktop-1',
      'grok-live',
      [
        { role: 'user', text: ' Check the repo ', at: 1700000000.4 },
        { role: 'assistant', text: '   ', at: 1700000001 },
        { role: 'assistant', text: 'On it.', at: 1700000002 }
      ],
      'sess_1'
    )
    expect(body).toEqual({
      call_id: 'desktop-1',
      engine: 'grok-live',
      chat_id: 'sess_1',
      turns: [
        { index: 0, role: 'user', text: 'Check the repo', at: 1700000000 },
        { index: 1, role: 'assistant', text: 'On it.', at: 1700000002 }
      ]
    })
  })

  it('saves nothing for a call with no words, and a call with no chat as its own', () => {
    expect(saveBody('c', 'gpt-live', [{ role: 'user', text: ' ', at: 1 }])).toBeNull()
    expect(saveBody('c', 'gpt-live', [{ role: 'user', text: 'hi', at: 1 }])).not.toHaveProperty('chat_id')
    expect(newCallId()).toMatch(/^desktop-[0-9a-f-]{36}$/)
  })

  it('numbers a resumed call’s new turns after the saved ones', () => {
    const body = saveBody('desktop-1', 'gemini-live', [{ role: 'user', text: 'and one more thing', at: 5 }], 'chat', 4)!
    expect((body.turns as { index: number }[]).map(t => t.index)).toEqual([4])
    expect(body.call_id).toBe('desktop-1')
  })

  it("names a resumed call's home and the side chat its new requests ran in", () => {
    const body = saveBody(
      'desktop-1', 'gpt-live', [{ role: 'user', text: 'and one more thing', at: 5 }], 'chat', 4, null, 'side-1'
    )!
    expect(body).toMatchObject({ call_id: 'desktop-1', chat_id: 'chat', side_chat_id: 'side-1' })
    expect((body.turns as { index: number }[]).map(t => t.index)).toEqual([4])
  })

  it('names the ring of a call from Hermes with its chat, so the host hands the chat what was said', () => {
    const turns = [{ role: 'user' as const, text: 'book it for six', at: 1 }]
    expect(saveBody('c', 'gpt-live', turns, 'chat', 0, 'ring-1')).toHaveProperty('ring_id', 'ring-1')
    expect(saveBody('c', 'gpt-live', turns, null, 0, 'ring-1')).not.toHaveProperty('ring_id')
    expect(saveBody('c', 'gpt-live', turns, 'chat')).not.toHaveProperty('ring_id')
  })
})
