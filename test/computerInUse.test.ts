import { describe, expect, it } from 'vitest'
import { ComputerInUseReporter, HOLD_S, type InUseDeps } from '../src/renderer/src/state/computerInUse'

function harness(overrides: Partial<InUseDeps> = {}) {
  const sent: { profile?: string; body: Record<string, unknown> }[] = []
  let using = true
  const reporter = new ComputerInUseReporter({
    device: 'windows',
    send: async (profile, body) => {
      sent.push({ profile, body })
    },
    takes: async () => true,
    inUse: async () => using,
    ...overrides
  })
  return {
    reporter,
    sent,
    setUsing(value: boolean) {
      using = value
    }
  }
}

describe('computer in use', () => {
  it("tells each of the host's profiles while it's in use, the default one by no profile", async () => {
    const { reporter, sent } = harness()
    await reporter.tick(['default', 'atlas'])
    expect(sent).toEqual([
      { profile: undefined, body: { device: 'windows', hold_s: HOLD_S } },
      { profile: 'atlas', body: { device: 'windows', hold_s: HOLD_S } }
    ])
  })

  it('lets every profile go once nobody is using it, and only once', async () => {
    const { reporter, sent, setUsing } = harness()
    await reporter.tick(['default', 'atlas'])
    sent.length = 0
    setUsing(false)
    await reporter.tick(['default', 'atlas'])
    expect(sent.map(s => s.body.hold_s)).toEqual([0, 0])
    sent.length = 0
    await reporter.tick(['default', 'atlas'])
    expect(sent).toEqual([])
  })

  it('sends nothing while nobody is using it', async () => {
    const { reporter, sent, setUsing } = harness()
    setUsing(false)
    await reporter.tick(['default'])
    expect(sent).toEqual([])
  })

  it('lets a profile the host no longer has go', async () => {
    const { reporter, sent } = harness()
    await reporter.tick(['default', 'atlas'])
    sent.length = 0
    await reporter.tick(['default'])
    expect(sent).toEqual([
      { profile: 'atlas', body: { device: 'windows', hold_s: 0 } },
      { profile: undefined, body: { device: 'windows', hold_s: HOLD_S } }
    ])
  })

  it('lets everything go with the host', async () => {
    const { reporter, sent } = harness()
    await reporter.tick(['atlas'])
    sent.length = 0
    reporter.dispose()
    await reporter.settled()
    expect(sent).toEqual([{ profile: 'atlas', body: { device: 'windows', hold_s: 0 } }])
  })

  it("sends nothing to a plugin that doesn't take reports, and a failed send or check counts as not in use", async () => {
    const { reporter, sent } = harness({ takes: async p => p !== 'old' })
    await reporter.tick(['old'])
    expect(sent).toEqual([])
    const failing = harness({ inUse: async () => { throw new Error('gone') } })
    await failing.reporter.tick(['default'])
    expect(failing.sent).toEqual([])
    const dropped = harness({ send: async () => { throw new Error('offline') } })
    await expect(dropped.reporter.tick(['default'])).resolves.toBeUndefined()
  })

  it('holds nothing again for a read that was on its way when the host went', async () => {
    let answer: (v: boolean) => void = () => {}
    const { reporter, sent } = harness({ inUse: () => new Promise<boolean>(r => { answer = r }) })
    const pending = reporter.tick(['atlas'])
    await new Promise(r => setTimeout(r, 0))
    reporter.dispose()
    answer(true)
    await pending
    await reporter.settled()
    expect(sent).toEqual([])
  })

  it('runs ticks in order, so a later "not in use" is the one that stands', async () => {
    const answers: ((v: boolean) => void)[] = []
    const { reporter, sent } = harness({ inUse: () => new Promise<boolean>(r => { answers.push(r) }) })
    const first = reporter.tick(['atlas'])
    const second = reporter.tick(['atlas'])
    await new Promise(r => setTimeout(r, 0))
    // The second read waits for the first tick to finish.
    expect(answers).toHaveLength(1)
    answers[0](true)
    await first
    await new Promise(r => setTimeout(r, 0))
    answers[1](false)
    await second
    expect(sent.map(s => s.body.hold_s)).toEqual([HOLD_S, 0])
  })
})
