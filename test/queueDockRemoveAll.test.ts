// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it } from 'vitest'
import { GatewayError } from '../src/renderer/src/gateway'
import type { QueuedPrompt } from '../src/renderer/src/state/chatQueue'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const row = (id: string): QueuedPrompt => ({ admissionId: id, inputId: id, text: 'Check the deploy', status: 'queued', sequence: 1, canSendNow: true, canEdit: true, steering: false, starting: false, automated: true })
const done = async () => {}

describe('the queue dock’s Remove All', () => {
  it('keeps the first refusal’s words, as /queue clear does', async () => {
    // TSX, loaded by path as the other component tests do.
    const path = '../src/renderer/src/components/ChatQueueDock.tsx'
    const { ChatQueueDock } = (await import(/* @vite-ignore */ path)) as { ChatQueueDock: unknown }
    const refusals: Record<string, Error> = { a: new GatewayError('started', 0, 'admission_started'), b: new Error('offline') }
    const onCancel = async (each: QueuedPrompt) => {
      if (refusals[each.admissionId]) throw refusals[each.admissionId]
    }
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    await act(async () => root.render(createElement(ChatQueueDock as never, { rows: [row('a'), row('b'), row('c')], chatKey: 'c', onSendNow: done, onEdit: done, onCancel, onDiscard: done, onResend: done })))
    const toggle = host.querySelector('.queue-summary-toggle') as HTMLButtonElement
    if (toggle.getAttribute('aria-expanded') !== 'true') await act(async () => toggle.click())
    const removeAll = [...host.querySelectorAll('button')].find(each => each.textContent === 'Remove All') as HTMLButtonElement
    expect(removeAll).toBeTruthy()
    await act(async () => removeAll.click())
    expect(host.querySelector('.queue-notice')?.textContent).toBe('Hermes already started on it.')
    await act(async () => root.unmount())
  })
})
