import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_DISPLAY, opensThoughtCard, opensToolCard, type ChatDisplay } from '../src/renderer/src/state/display'
import { newestRunningStep, type Row } from '../src/renderer/src/state/runs'
import type { ThinkingItem, ToolItem } from '../src/renderer/src/state/transcript'

beforeAll(() => {
  const store = new Map<string, string>()
  Object.assign(globalThis, {
    window: Object.assign(globalThis.window ?? {}, {
      conduit: new Proxy({ platform: 'linux' } as Record<string, unknown>, { get: (t, k: string) => (k in t ? t[k] : () => () => {}) }),
      addEventListener() {},
      removeEventListener() {}
    }),
    localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) }
  })
})

const user = { kind: 'user', key: 'u1', text: 'Look it up' }
const thought = (key: string, text: string): ThinkingItem => ({ kind: 'thinking', key, text, streaming: false })
const tool = (key: string, status: 'running' | 'done' = 'done'): ToolItem => ({
  kind: 'tool',
  key,
  toolId: key,
  name: 'read',
  status,
  at: 0,
  args: `{"path":"${key}.txt"}`,
  ...(status === 'done' ? { result: `result-${key}` } : {})
})

async function transcript() {
  const path = '../src/renderer/src/components/Transcript.tsx'
  const { Transcript } = (await import(/* @vite-ignore */ path)) as { Transcript: unknown }
  return Transcript
}

function details(markup: string, cls: string): { open: boolean; body: string }[] {
  const pattern = new RegExp(`<details class="${cls}"([^>]*)>([\\s\\S]*?)</details>`, 'g')
  return [...markup.matchAll(pattern)].map(m => ({ open: /\bopen\b/.test(m[1]!), body: m[2]! }))
}

describe('While running scope helpers', () => {
  it('opens a thought card while live at turn scope and only while active at step scope', () => {
    const display = { ...DEFAULT_DISPLAY, openThinking: 'running' as const }
    expect(opensThoughtCard(display, true, false)).toBe(true)
    expect(opensThoughtCard(display, false, true)).toBe(false)
    expect(opensThoughtCard({ ...display, runningScope: 'step' }, true, false)).toBe(false)
    expect(opensThoughtCard({ ...display, runningScope: 'step' }, true, true)).toBe(true)
    expect(opensThoughtCard({ ...display, runningScope: 'step', openThinking: 'never' }, true, true)).toBe(false)
    expect(opensThoughtCard({ ...display, runningScope: 'step', openThinking: 'always' }, false, false)).toBe(true)
  })

  it('opens a tool card while live only at step scope, or Always', () => {
    const display: ChatDisplay = { ...DEFAULT_DISPLAY, openRunningSteps: true }
    expect(opensToolCard(display, true, true), 'Whole turn keeps tool details folded').toBe(false)
    const step = { ...display, runningScope: 'step' as const }
    expect(opensToolCard(step, true, true)).toBe(true)
    expect(opensToolCard(step, true, false)).toBe(false)
    expect(opensToolCard(step, false, true), 'once the turn is done').toBe(false)
    expect(opensToolCard({ ...step, openRunningSteps: false }, true, true), 'When I open them').toBe(false)
    expect(opensToolCard({ ...step, expandTools: true }, false, false), 'Always').toBe(true)
  })

  it('picks the newest step of the newest run whose kind While running opens', () => {
    const rows: Row[] = [
      { type: 'item', item: user as never },
      {
        type: 'steps',
        id: 'r1',
        trailing: true,
        items: [thought('r1', 'One'), tool('t1'), thought('r2', 'Two'), tool('t2', 'running')]
      }
    ]
    const inTurn = () => true
    const all = () => true
    const thoughts = (item: { kind: string }) => item.kind === 'thinking'
    const tools = (item: { kind: string }) => item.kind === 'tool'
    expect(newestRunningStep(rows, inTurn, all)).toBe('t2')
    expect(newestRunningStep(rows, inTurn, thoughts)).toBe('r2')
    expect(newestRunningStep(rows, inTurn, tools)).toBe('t2')
    // A step from an earlier turn never counts.
    expect(newestRunningStep(rows, key => key !== 't2', all)).toBe('r2')
    expect(newestRunningStep(rows, key => key !== 't2' && key !== 'r2', all)).toBe('t1')
    expect(newestRunningStep(rows, inTurn, () => false), 'no eligible step: nothing opens').toBeUndefined()
    // The answer streaming below the run, and a queued prompt for the next turn, do not end it.
    const replying: Row[] = [
      ...rows,
      { type: 'item', item: { kind: 'assistant', key: 'a1', text: 'Here it is', streaming: true } as never },
      { type: 'item', item: { kind: 'user', key: 'u9', text: 'Then this', pending: true } as never }
    ]
    expect(newestRunningStep(replying, inTurn, all)).toBe('t2')
    // A question, an interim note, a steer or a finished reply after the run does: nothing older opens either.
    for (const after of [
      { kind: 'clarify', key: 'q1' },
      { kind: 'assistant', key: 'a2', text: 'Checking…', interim: 'whole' },
      { kind: 'assistant', key: 'a3', text: 'Done.', streaming: false },
      { kind: 'user', key: 'u8', text: 'Also check the docs', steer: true }
    ]) {
      const stopped: Row[] = [...rows, { type: 'item', item: after as never }]
      expect(newestRunningStep(stopped, inTurn, all)).toBeUndefined()
    }
    // A newest run whose newest step isn't eligible doesn't fall back to an older run.
    const twoRuns: Row[] = [
      { type: 'steps', id: 'old', trailing: false, items: [tool('t0')] },
      { type: 'item', item: thought('r9', 'Nine') as never }
    ]
    expect(newestRunningStep(twoRuns, inTurn, tools), 'the newest run is a thought, not the older tool run').toBeUndefined()
    // Only the newest step of the last live run, never a later hidden step (hidden steps are not drawn).
    const lone: Row[] = [
      { type: 'steps', id: 'r1', trailing: true, items: [thought('r1', 'One'), tool('t1')] },
      { type: 'item', item: thought('r3', 'Three') as never }
    ]
    expect(newestRunningStep(lone, inTurn, all)).toBe('r3')
  })
})

describe('One step at a time in the transcript', () => {
  beforeEach(async () => {
    const folds = await import('../src/renderer/src/state/foldChoices')
    folds.forgetFolds()
  })

  const draw = async (items: unknown[], display: Partial<ChatDisplay>, running = true) => {
    const Transcript = await transcript()
    return renderToStaticMarkup(
      createElement(Transcript as never, {
        state: { items, running },
        loading: false,
        error: null,
        chatId: 'c1',
        display: { ...DEFAULT_DISPLAY, openThinking: 'running', ...display }
      } as never)
    )
  }

  it('opens only the newest thinking or tool card, folding the previous one as the next step starts', async () => {
    const items = [user, thought('r1', 'Thought one'), tool('t1'), thought('r2', 'Thought two')]
    const markup = await draw(items, { runningScope: 'step', openRunningSteps: true })
    const thoughts = details(markup, 'thinking')
    expect(thoughts.map(t => t.open)).toEqual([false, true])
    expect(thoughts[1]!.body).toContain('Thought two')
    expect(details(markup, 'card-details').map(t => t.open)).toEqual([false])

    // A tool starting next folds the thought and opens the tool card, its input shown while it runs.
    const next = await draw([...items, tool('t2', 'running')], { runningScope: 'step', openRunningSteps: true })
    expect(details(next, 'thinking').every(t => !t.open)).toBe(true)
    const cards = details(next, 'card-details')
    expect(cards.map(t => t.open)).toEqual([false, true])
    expect(cards[1]!.body).toContain('Input')
    expect(cards[1]!.body).toContain('t2.txt')
  })

  it('keeps the whole turn open at Whole turn, as before, and folds every card once the reply is done', async () => {
    const items = [user, thought('r1', 'Thought one'), tool('t1'), thought('r2', 'Thought two')]
    const whole = await draw(items, { runningScope: 'turn', openRunningSteps: true })
    expect(details(whole, 'thinking').map(t => t.open)).toEqual([true, true])
    expect(details(whole, 'card-details').map(t => t.open)).toEqual([false])

    const done = await draw(items, { runningScope: 'step', openRunningSteps: true }, false)
    expect(details(done, 'thinking').every(t => !t.open)).toBe(true)
    expect(details(done, 'card-details').every(t => !t.open)).toBe(true)
  })

  it('follows only the kinds While running opens', async () => {
    const items = [user, thought('r1', 'Thought one'), tool('t1'), thought('r2', 'Thought two')]
    // Thinking is When I open them: the newest tool card stays the active step through the thought.
    const toolsOnly = await draw(items, { runningScope: 'step', openThinking: 'never', openRunningSteps: true })
    expect(details(toolsOnly, 'thinking').every(t => !t.open)).toBe(true)
    expect(details(toolsOnly, 'card-details').map(t => t.open)).toEqual([true])
    // Tool cards are When I open them: only the newest thought opens, the earlier thought folds.
    const thoughtsOnly = await draw(items, { runningScope: 'step', openThinking: 'running', openRunningSteps: false })
    expect(details(thoughtsOnly, 'thinking').map(t => t.open)).toEqual([false, true])
    // Hidden steps don't move the active card: with Thinking Off the tool card stays open.
    const hiddenThinking = await draw(items, { runningScope: 'step', openThinking: 'running', openRunningSteps: true, thinking: 'off' })
    expect(details(hiddenThinking, 'thinking')).toHaveLength(0)
    expect(details(hiddenThinking, 'card-details').map(t => t.open)).toEqual([true])
  })

  it('keeps a card the reader opened or closed, against the default', async () => {
    const folds = await import('../src/renderer/src/state/foldChoices')
    const chat = folds.foldChatKey(undefined, 'c1')
    const items = [user, thought('r1', 'Thought one'), tool('t1'), thought('r2', 'Thought two')]
    // Opened by hand earlier: the folded tool card stays open.
    folds.rememberFold(chat, folds.foldKeys('t1', 't1'), true)
    const openedTool = await draw(items, { runningScope: 'step', openRunningSteps: true })
    expect(details(openedTool, 'card-details').map(t => t.open)).toEqual([true])
    // Closed by hand while active: the newest thought stays folded.
    folds.rememberFold(chat, folds.thoughtFoldKeys({ key: 'r2', text: 'Thought two', streaming: false }), false)
    const closedThought = await draw(items, { runningScope: 'step', openRunningSteps: true })
    expect(details(closedThought, 'thinking').map(t => t.open)).toEqual([false, false])
  })

  it("doesn't record the scope's own open and fold as the reader's picks", async () => {
    const folds = await import('../src/renderer/src/state/foldChoices')
    const chat = folds.foldChatKey(undefined, 'c1')
    const keys = folds.thoughtFoldKeys({ key: 'r2', text: 'Thought two', streaming: false })
    // Automatic opening (opens 1 -> 2) never runs onToggle at mount; the automatic fold fires a toggle
    // with the state matching the new default, which is not a pick.
    folds.noteFoldToggle(chat, keys, false, false)
    expect(folds.foldChoice(chat, keys)).toBeUndefined()
    // A pick is kept once it differs from the default, and then kept as-is.
    folds.noteFoldToggle(chat, keys, true, false)
    expect(folds.foldChoice(chat, keys)).toBe(true)
    folds.noteFoldToggle(chat, keys, false, true)
    expect(folds.foldChoice(chat, keys)).toBe(false)
  })
})
