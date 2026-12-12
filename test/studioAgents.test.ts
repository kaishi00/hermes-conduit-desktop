import { describe, expect, it } from 'vitest'
import { liveAgent, onWork, shownState, stepCount, type AgentStep } from '../src/shared/studio'

const steps = (...s: AgentStep['state'][]): AgentStep[] => s.map((state, i) => ({ text: `step ${i + 1}`, state }))

describe('how an agent at work shows', () => {
  it('stays working while it has steps left, between its calls, and not once they are done or it left', () => {
    expect(onWork({ state: 'idle', steps: steps('done', 'now', 'next') })).toBe(true)
    expect(shownState({ state: 'waiting', steps: steps('now') })).toBe('working')
    expect(shownState({ state: 'idle', steps: steps('done', 'done') })).toBe('idle')
    expect(shownState({ state: 'gone', steps: steps('now') })).toBe('gone')
    expect(shownState({ state: 'working' })).toBe('working')
  })

  it('names on the Stage the first agent on a piece of work that says what it is doing', () => {
    const agents = [
      { name: 'Quiet', state: 'idle' as const, status: 'Done for now', steps: steps('done') },
      { name: 'Ana', state: 'idle' as const, status: 'Rendering shot 7', steps: steps('done', 'now') },
      { name: 'Bo', state: 'working' as const, status: 'Cutting' }
    ]
    expect(liveAgent(agents)?.name).toBe('Ana')
    expect(liveAgent([{ name: 'Mute', state: 'working' as const, status: null }])).toBeUndefined()
  })

  it('counts the step underway, or the steps done when none is underway', () => {
    expect(stepCount(steps('done', 'now', 'next'))).toEqual({ n: 2, m: 3 })
    expect(stepCount(steps('next', 'next'))).toEqual({ n: 0, m: 2 })
    expect(stepCount(steps('done', 'next', 'next'))).toEqual({ n: 1, m: 3 })
  })
})
