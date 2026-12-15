// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { waitingFromResponse } from '../src/renderer/src/state/needsYou'

it('answers a kept bot’s exact request in Needs you, without opening its chat or sending twice', async () => {
  const id = 'a'.repeat(32)
  const command = "printf 'full  preview'\n  printf ok"
  const wire = { waiting: [{ id, kind: 'approval', title: 'Beeper', at: 1,
    session_ids: ['bot-chat'], approval: { command, choices: ['once', 'deny'] } }] }
  const [row] = waitingFromResponse(wire, 'beeper')
  const keptHttp = vi.fn(async () => ({ ok: true, value: { ok: true, status: 'answered' } }))
  ;(window as unknown as { conduit: unknown }).conduit = { keptHttp }
  const source = '../src/renderer/src/components/NeedsYou.tsx'
  const { NeedsYou } = (await import(/* @vite-ignore */ source)) as { NeedsYou: never }
  const open = vi.fn()
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  try {
    await act(async () => root.render(createElement(NeedsYou, {
      waiting: [], requests: [], otherWaiting: [{ ...row, host: 'https://kept.example' }],
      shownHost: 'https://shown.example', listAvailable: true, onOpenOther: open, openLiveId: null
    } as never)))
    expect(host.querySelector('pre')?.textContent).toBe(command)
    const once = [...host.querySelectorAll('button')].find(b => b.textContent === 'Allow once')!
    await act(async () => { once.click(); once.click() })
    expect(open).not.toHaveBeenCalled()
    expect(keptHttp).toHaveBeenCalledTimes(1)
    expect(keptHttp).toHaveBeenCalledWith('https://kept.example',
      `/api/plugins/conduit_push/waiting/${id}/answer?profile=beeper`, 'POST', { session_id: 'bot-chat', choice: 'once' })
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})
