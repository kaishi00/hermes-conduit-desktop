// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import { renderHook, settle } from './hookHarness'
import { useCommands } from '../src/renderer/src/state/useCommands'

type Props = { profile?: string; connected: boolean; opening: boolean }
let answers: { profile: unknown; answer: (outcome: unknown) => void }[] = []

beforeEach(() => {
  answers = []
  ;(window as unknown as { conduit: unknown }).conduit = {
    rpcOutcome: (method: string, params: Record<string, unknown>) =>
      method === 'commands.catalog'
        ? new Promise(resolve => answers.push({ profile: params.profile, answer: resolve }))
        : Promise.resolve({ ok: true, result: {} }),
    httpOutcome: async () => ({ ok: false, error: 'none', code: 404 }),
    onEvent: () => () => {}
  }
})

const catalog = (name: string) => ({ ok: true, result: { pairs: [[`/${name}`, `${name} command`]] } })
const names = (commands: { name: string }[]) => commands.map(command => command.name)

describe('useCommands (hermes-conduit issue 4264)', () => {
  it("drops an old profile's read that answers while the next profile's chat opens", async () => {
    const hook = renderHook((p: Props) => useCommands(p.profile, p.connected, p.opening), { profile: 'furina', connected: true, opening: false })
    expect(answers.map(a => a.profile)).toEqual(['furina'])
    hook.rerender({ profile: 'zhongli', connected: true, opening: true })
    answers[0]!.answer(catalog('furinaonly'))
    await settle()
    expect(names(hook.result())).not.toContain('furinaonly')
    hook.rerender({ profile: 'zhongli', connected: true, opening: false })
    expect(answers.map(a => a.profile)).toEqual(['furina', 'zhongli'])
    answers[1]!.answer(catalog('zhonglionly'))
    await settle()
    expect(names(hook.result())).toContain('zhonglionly')
    hook.unmount()
  })

  it("shows the built-in commands, not the last profile's, while the next profile's chat opens", async () => {
    const hook = renderHook((p: Props) => useCommands(p.profile, p.connected, p.opening), { profile: 'furina', connected: true, opening: false })
    answers[0]!.answer(catalog('furinaonly'))
    await settle()
    expect(names(hook.result())).toContain('furinaonly')
    hook.rerender({ profile: 'zhongli', connected: true, opening: true })
    await settle()
    expect(names(hook.result())).not.toContain('furinaonly')
    hook.unmount()
  })

  it('reads again at the next chance after a failed read', async () => {
    const hook = renderHook((p: Props) => useCommands(p.profile, p.connected, p.opening), { profile: 'furina', connected: true, opening: false })
    answers[0]!.answer({ ok: false, error: 'busy', code: 500 })
    await settle()
    hook.rerender({ profile: 'furina', connected: true, opening: true })
    hook.rerender({ profile: 'furina', connected: true, opening: false })
    expect(answers).toHaveLength(2)
    hook.unmount()
  })
})
