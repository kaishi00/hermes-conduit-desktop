import { describe, expect, it } from 'vitest'
import { profileReasoning, saveProfileReasoning, withProfileReasoning } from '../src/renderer/src/state/profileReasoning'
import { helperReasoningBody, parseModelSettings } from '../src/renderer/src/state/helperModels'
import { modelBody, parseWorkSettings, withWorkModel, withWorkReasoning } from '../src/renderer/src/state/workSettings'

describe('a profile’s reasoning', () => {
  it('reads Hermes’ key first, then the phone’s old one, else Medium', () => {
    expect(profileReasoning({ agent: { reasoning_effort: 'high' }, reasoning: 'low' })).toBe('high')
    expect(profileReasoning({ agent: { reasoning_effort: '' }, reasoning: 'low' })).toBe('low')
    expect(profileReasoning({ agent: { reasoning_effort: false } })).toBe('none')
    expect(profileReasoning({ agent: { reasoning_effort: 'Off' } })).toBe('none')
    expect(profileReasoning({})).toBe('medium')
    expect(profileReasoning(null)).toBe('medium')
  })

  it('saves into agent.reasoning_effort and keeps the rest of the config', async () => {
    expect(withProfileReasoning({ agent: { max_turns: 9 }, model: 'm' }, 'xhigh')).toEqual({ agent: { max_turns: 9, reasoning_effort: 'xhigh' }, model: 'm' })
    const calls: [string, string, unknown][] = []
    await saveProfileReasoning(
      async (method, path, body) => {
        calls.push([method, path, body])
        return method === 'GET' ? { agent: { reasoning_effort: 'low' } } : {}
      },
      'furina',
      'max'
    )
    expect(calls[0]).toEqual(['GET', '/api/config?profile=furina', undefined])
    expect(calls[1]).toEqual(['PUT', '/api/config?profile=furina', { config: { agent: { reasoning_effort: 'max' } }, profile: 'furina' }])
  })
})

describe('a helper’s reasoning', () => {
  it('is read per slot and saved with its model, null going back to the chat’s', () => {
    const [own, follows] = parseModelSettings({
      tasks: [
        { task: 'compression', provider: 'openrouter', model: 'small', reasoning_effort: 'low' },
        { task: 'vision', provider: 'auto', model: '', reasoning_effort: null }
      ]
    }).slots
    expect(own!.reasoningEffort).toBe('low')
    expect(follows!.reasoningEffort).toBe('')
    expect(helperReasoningBody(own!, 'high')).toEqual({ scope: 'auxiliary', task: 'compression', provider: 'openrouter', model: 'small', reasoning_effort: 'high' })
    expect(helperReasoningBody(follows!, '')).toEqual({ scope: 'auxiliary', task: 'vision', provider: 'auto', model: '', reasoning_effort: null })
  })
})

describe('the Workstream Model’s reasoning', () => {
  it('runs the Bot Chat’s model at a level of its own on Same as Bot Chat', () => {
    const level = parseWorkSettings({ workstream_model: { reasoning_effort: 'high' } }).model
    expect(level).toEqual({ model: '', provider: undefined, reasoningEffort: 'high' })
    expect(modelBody(level)).toEqual({ reasoning_effort: 'high' })
    expect(withWorkReasoning(null, 'low')).toEqual({ model: '', provider: undefined, reasoningEffort: 'low' })
    expect(withWorkReasoning(level, '')).toBeNull()
    // A model picked keeps the level; Same as Bot Chat keeps it too, and drops the provider.
    const picked = withWorkModel(level, 'anthropic', 'claude-sonnet-5-5')
    expect(modelBody(picked)).toEqual({ model: 'claude-sonnet-5-5', provider: 'anthropic', reasoning_effort: 'high' })
    expect(modelBody(withWorkModel(picked, 'anthropic', ''))).toEqual({ reasoning_effort: 'high' })
    expect(withWorkModel(null, '', '')).toBeNull()
    expect(modelBody(withWorkReasoning(picked, ''))).toEqual({ model: 'claude-sonnet-5-5', provider: 'anthropic' })
  })
})
