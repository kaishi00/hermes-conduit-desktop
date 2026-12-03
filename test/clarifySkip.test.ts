// @vitest-environment happy-dom
import { act, createElement, type ComponentType } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PendingRequest } from '../src/shared/ipc'
import { rowCards, waitingFromResponse } from '../src/renderer/src/state/needsYou'
import { WAITING_CHANGED } from '../src/renderer/src/state/lockAnswer'

vi.mock('../src/renderer/src/gateway', () => ({ gateway: { rpc: vi.fn() } }))

// By a path tsc doesn't follow: the node config that checks tests has no JSX (as archivedChats.test.ts does).
const component = '../src/renderer/src/components/RequestCard'
const { RequestCard } = (await import(/* @vite-ignore */ component)) as {
  RequestCard: ComponentType<{ request: PendingRequest; chatTitle?: string }>
}
const mounted: Root[] = []
afterEach(() => {
  for (const root of mounted.splice(0)) act(() => root.unmount())
  document.body.innerHTML = ''
})

function draw(params: Record<string, unknown>): string[] {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push(root)
  const request = { id: 'r1', method: 'clarify', params, sessionId: 's1' } as unknown as PendingRequest
  act(() => root.render(createElement(RequestCard, { request })))
  return [...host.querySelectorAll('button')].map(b => b.textContent?.trim() ?? '')
}

describe('a question card', () => {
  it('offers one Skip for a lone question (araidai, 2026-11-30)', () => {
    const buttons = draw({ questions: [{ qid: 'a', question: 'Did the pictures show?', choices: ['Yes', 'No'] }] })
    expect(buttons.filter(b => b === 'Skip')).toHaveLength(1)
    expect(buttons).not.toContain('Skip all')
  })
  it('offers Skip all while two or more wait, as on the phone', () => {
    const two = [{ qid: 'a', question: 'One?' }, { qid: 'b', question: 'Two?' }]
    expect(draw({ questions: two })).toContain('Skip all')
    // One of them answered already: the other's own Skip is enough.
    expect(draw({ questions: two, answers: { a: 'yes' } })).not.toContain('Skip all')
  })
})

// Issue 1011: Skip all on Hermes' card answers each question still open on it, so the plugin's rows for them
// mustn't draw their cards again from the rows read before the click.
describe("Skip all on Hermes' card", () => {
  const row = (requestId: string, question: string) => ({
    id: `w-${requestId}`,
    kind: 'question',
    session_ids: ['s-skip'],
    title: 'Release',
    summary: question,
    questions: 1,
    at: 20,
    decision: { kind: 'clarify', request_id: requestId, question, choices: ['Yes', 'No'] }
  })
  async function skipAll(session: string, answered: boolean) {
    const answerRequest = vi.fn(async () => answered)
    const events: string[] = []
    const seen = (event: Event) => events.push(event.type)
    window.addEventListener(WAITING_CHANGED, seen)
    ;(window as unknown as { conduit: unknown }).conduit = { answerRequest }
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    mounted.push(root)
    const questions = [{ qid: 'a', question: 'Zone?' }, { qid: 'b', question: 'Size?' }, { qid: 'c', question: 'Colour?' }]
    const request = { id: 'r-skip', method: 'clarify', params: { questions, answers: { c: 'Red' } }, sessionId: session } as unknown as PendingRequest
    act(() => root.render(createElement(RequestCard, { request })))
    const button = [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Skip all')!
    await act(async () => button.click())
    window.removeEventListener(WAITING_CHANGED, seen)
    const rows = waitingFromResponse(
      { waiting: [row('p-a', 'Zone?'), row('p-b', 'Size?'), row('p-c', 'Colour?')].map(r => ({ ...r, session_ids: [session] })), card_answers: true },
      'furina'
    )
    return { answerRequest, events, drawn: rowCards(rows, [], 'furina', [session]).map(c => c.id) }
  }

  it('notes every question it left blank once Hermes takes it, and reads the lists again', async () => {
    const { answerRequest, events, drawn } = await skipAll('s-skip-1', true)
    expect(answerRequest).toHaveBeenCalledWith('r-skip', {})
    expect(events).toEqual([WAITING_CHANGED])
    // Colour? was answered on the card before Skip all, not by it: Skip all doesn't note it.
    expect(drawn).toEqual(['relay-p-c'])
  })

  it('notes nothing when Hermes refuses it, so the relay cards stay', async () => {
    const { events, drawn } = await skipAll('s-skip-2', false)
    expect(events).toEqual([])
    expect(drawn).toEqual(['relay-p-a', 'relay-p-b', 'relay-p-c'])
  })
})
