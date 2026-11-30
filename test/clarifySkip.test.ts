// @vitest-environment happy-dom
import { act, createElement, type ComponentType } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PendingRequest } from '../src/shared/ipc'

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
