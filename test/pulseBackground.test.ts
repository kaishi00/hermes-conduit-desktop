// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { parseCard } from '../src/renderer/src/state/pulse'
import { gateway } from '../src/renderer/src/gateway'
import { settle } from './hookHarness'

const components = '../src/renderer/src/components/'
const { PulseBackground } = await import(/* @vite-ignore */ components + 'PulseBackground.tsx')
const revision = 'a'.repeat(64)
const confirm = 'b'.repeat(64)
const preview = { ok: true, profile: 'lab', text: 'Draft only. Do not send. <img src=x>', confirm }
const status = { url: 'test', username: 'owner', phase: 'open' }
const box = document.createElement('div')
let root: ReturnType<typeof createRoot>
const render = (key = 'original') => act(() => root.render(createElement(PulseBackground, {
  key, card: 9, profile: 'lab', revision, label: 'Draft', owner: JSON.stringify(['test', 'owner', null]), disabled: false
})))
beforeEach(() => {
  vi.stubGlobal('conduit', { status: async () => ({ ...status }) })
  root = createRoot(box)
  render()
})
afterEach(() => {
  act(() => root.unmount())
  status.username = 'owner'
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
async function tap(label: string) {
  const button = Array.from(box.querySelectorAll('button')).find(b => b.textContent?.includes(label))!
  act(() => { button.click(); button.click() })
  await settle()
}

it('reviews the exact request and only starts once after explicit confirmation', async () => {
  const http = vi.spyOn(gateway, 'http').mockResolvedValueOnce(preview).mockResolvedValue({ ok: true, ref: 'W2' })
  await tap('Draft')
  expect(box.textContent).toContain(preview.text)
  expect(box.querySelector('img')).toBeNull()
  await tap('Start task')
  expect(http.mock.calls).toEqual([['POST', '/api/plugins/conduit_push/pulse/background?conduit_profile=lab', { card: 9, revision }, undefined, undefined, 'test'],
    ['POST', '/api/plugins/conduit_push/pulse/background?conduit_profile=lab', { card: 9, revision, confirm }, undefined, undefined, 'test']])
  expect(box.textContent).toContain('W2')
})
it('cancel never starts, switching accounts invalidates confirmation', async () => {
  const http = vi.spyOn(gateway, 'http').mockResolvedValue(preview)
  await tap('Draft')
  await tap('Cancel')
  await tap('Draft')
  status.username = 'other'
  await tap('Start task')
  expect(http).toHaveBeenCalledTimes(2)
  expect(http.mock.calls.every(c => !('confirm' in (c[2] as object)))).toBe(true)
})
it('does not retry a lost answer and reopens only the existing Work reference', async () => {
  const http = vi.spyOn(gateway, 'http').mockResolvedValueOnce(preview).mockRejectedValueOnce(new Error())
    .mockResolvedValue({ ok: true, existing: true, ref: 'W3' })
  await tap('Draft')
  await tap('Start task')
  expect(box.textContent).toContain('unconfirmed')
  await tap('Draft')
  expect(http).toHaveBeenCalledTimes(3)
  expect(box.textContent).toContain('W3')
  expect(box.textContent).not.toContain('Start task')
})
it('drops a late preview after replacing the dashboard or card', async () => {
  let answer!: (value: unknown) => void
  vi.spyOn(gateway, 'http').mockReturnValue(new Promise(resolve => { answer = resolve }))
  await tap('Draft')
  render('next')
  answer(preview)
  await settle()
  expect(box.textContent).not.toContain('Start task')
})
it('hides the choice for older plugins and refuses another profile', async () => {
  expect(parseCard({ id: 9 })?.background).toBeUndefined()
  expect(parseCard({ id: 9, background: { profile: 'lab', revision } })?.background?.revision).toBe(revision)
  vi.spyOn(gateway, 'http').mockResolvedValue({ ...preview, profile: 'other' })
  await tap('Draft')
  expect(box.textContent).not.toContain(preview.text)
})

it('offers Work in the destination menu without opening a chat or marking Do it', async () => {
  const { PulsePage } = await import(/* @vite-ignore */ components + 'PulsePage.tsx')
  const { parseFeed } = await import('../src/renderer/src/state/pulse')
  const http = vi.spyOn(gateway, 'http').mockResolvedValueOnce(preview).mockResolvedValue({ ok: true, ref: 'W1' })
  const onOpenChat = vi.fn()
  const acted = vi.fn().mockResolvedValue(undefined)
  const done = vi.fn().mockResolvedValue(undefined)
  const dismiss = vi.fn().mockResolvedValue(undefined)
  const feed = parseFeed({ profile: 'lab', cards: [{
    id: 9, title: 'Scheduled followup', kind: 'noticed', news: 'Follow up', chat_id: 'cron',
    do_it_elsewhere: 'cron', profile: 'lab', background: { profile: 'lab', revision },
    look: { shape: 'plain', actions: [{ does: 'ask', label: 'Draft', say: 'Draft only. Do not send.' }] }
  }] })
  const pulse = { feed, availability: 'on', backgroundOwner: JSON.stringify(['test', 'owner', null]), done, dismiss, acted }
  const draft = document.createElement('textarea')
  document.body.append(box, draft)
  draft.value = 'unfinished'
  draft.focus()
  try {
    act(() => root.render(createElement(PulsePage, { pulse, onOpenChat })))
    const direct = box.querySelector<HTMLButtonElement>('article .primary')!
    expect(direct.textContent).toBe('Draft')
    act(() => { direct.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true })) })
    expect(box.querySelector('[role=menu]')?.textContent).not.toContain('Its chat')
    act(() => { Array.from(box.querySelectorAll<HTMLButtonElement>('[role=menuitem]')).find(b => b.textContent === 'Background task…')!.click() })
    await settle()
    await tap('Start task')
    expect(document.activeElement).toBe(draft)
    expect(draft.value).toBe('unfinished')
    expect(box.textContent).toContain('W1')
    expect(acted).not.toHaveBeenCalled()
    expect(onOpenChat).not.toHaveBeenCalled()
    expect(http).toHaveBeenCalledTimes(2)
    act(() => direct.click())
    await settle()
    expect(onOpenChat).toHaveBeenCalledWith({ id: null, profile: 'lab' }, expect.stringContaining('Draft only. Do not send.'))
    expect(acted).toHaveBeenCalledTimes(1)
    act(() => { Array.from(box.querySelectorAll<HTMLButtonElement>('article button')).find(b => b.textContent === 'Done')!.click() })
    await settle()
    expect(done).toHaveBeenCalledWith(9, true)
    act(() => { Array.from(box.querySelectorAll<HTMLButtonElement>('article button')).find(b => b.textContent === 'Not now')!.click() })
    act(() => box.querySelector<HTMLButtonElement>('[role=menuitem]')!.click())
    await settle()
    expect(dismiss).toHaveBeenCalledTimes(1)
    expect(http).toHaveBeenCalledTimes(2)
  } finally {
    draft.remove()
    box.remove()
  }
})
