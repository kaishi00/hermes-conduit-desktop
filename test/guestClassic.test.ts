// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { settle } from './hookHarness'
import type { GuestTurnRow } from '../src/shared/guestTypes'

async function mount(local = true, start = true) {
  const path = '../src/renderer/src/components/guest/GuestClassicBar.tsx'
  const { GuestClassicBar } = await import(/* @vite-ignore */ path)
  const marker = 'b'.repeat(64)
  const grant = vi.fn(async () => ({ ok: true, value: marker }))
  const stop = vi.fn(async () => {})
  const mic = vi.fn()
  const speak = vi.fn()
  const cancel = vi.fn()
  const send = vi.fn(async (): Promise<string> => 'my-turn')
  let heard!: (e: { id: string; ready?: boolean; text?: string }) => void
  vi.stubGlobal('conduit', { guest: { classicGrant: grant }, wake: {
    guestListen: mic, modelCopy: async () => 'installed',
    onGuestHeard: (listener: typeof heard) => { heard = listener; return () => undefined }
  } })
  vi.stubGlobal('speechSynthesis', { getVoices: () => [{ localService: local, lang: 'en-US' }], speak, cancel })
  vi.stubGlobal('SpeechSynthesisUtterance', class { constructor(public text: string) {} })
  const host = document.createElement('div')
  const root = createRoot(host)
  const render = async (turn = 'other', kind = 'done', text = 'unrelated', code = '') => {
    const row = { snapshot: { turn, state: { kind, code }, text } } as GuestTurnRow
    await act(async () => root.render(createElement(GuestClassicBar, {
      owner: 'one', bot: 'bot', turns: new Map([[turn, row]]), send, stop, close: vi.fn()
    })))
    await settle()
  }
  await render()
  const click = async (label: string) => {
    const button = Array.from(host.querySelectorAll('button')).find(b => b.textContent === label)!
    await act(async () => button.click())
    await settle()
  }
  if (start) await click('Call')
  const id = mic.mock.calls[0]?.[0]
  return { grant, marker, send, mic, speak, cancel, click, render, id, stop, host,
    hear: async (text?: string) => { await act(async () => heard({ id, text, ready: !text })); await settle() },
    unmount: () => act(() => root.unmount()) }
}

afterEach(() => vi.unstubAllGlobals())

describe('guest Classic', () => {
  it('mutes, submits only final words and speaks only the bound final reply', async () => {
    const f = await mount()
    try {
      await f.hear()
      await f.click('Mute microphone')
      await f.hear('ignored')
      expect(f.send).not.toHaveBeenCalled()
      await f.click('Unmute microphone')
      await f.hear()
      await f.hear('Dinner?')
      expect(f.send).toHaveBeenCalledExactlyOnceWith('Dinner?', f.marker)
      await f.render('my-turn', 'arriving', 'fragment')
      expect(f.speak).not.toHaveBeenCalled()
      await f.render('my-turn', 'done', '**[Yes](https://example.com)**')
      expect(f.speak).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ text: 'Yes', voice: expect.objectContaining({ localService: true }) }))
      await f.click('End call')
      expect(f.cancel).toHaveBeenCalledTimes(1)
      expect(f.mic).toHaveBeenLastCalledWith(f.id, 'end')
    } finally { await f.unmount() }
  })

  it('returns to listening after the host confirms Stop', async () => {
    const f = await mount()
    try {
      await f.hear()
      await f.hear('Dinner?')
      await f.render('my-turn', 'arriving', 'fragment')
      await f.click('Stop')
      expect(f.stop).toHaveBeenCalledOnce()
      await f.render('my-turn', 'failed', 'fragment', 'stopped')
      expect(f.mic.mock.calls.map(c => c[1])).toEqual(['listen', 'listen'])
      expect(f.speak).not.toHaveBeenCalled()
    } finally { await f.unmount() }
  })

  it('keeps an unstarted confirmation available when hidden', async () => {
    const f = await mount(true, false)
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    try {
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
      expect(f.mic).not.toHaveBeenCalled()
      expect(f.host.textContent).toContain('Classic call')
    } finally { hidden.mockRestore(); await f.unmount() }
  })

  it('discards a completed reply if the grant changed while waiting', async () => {
    const f = await mount()
    try {
      await f.hear()
      await f.hear('Dinner?')
      f.grant.mockResolvedValue({ ok: true, value: 'c'.repeat(64) })
      await f.render('my-turn', 'done', 'Do not read')
      expect(f.speak).not.toHaveBeenCalled()
      expect(f.mic).toHaveBeenLastCalledWith(f.id, 'end')
    } finally { await f.unmount() }
  })

  it('never opens the mic or submits text with only a cloud voice', async () => {
    const f = await mount(false)
    try {
      expect(f.mic.mock.calls.some(c => c[1] === 'listen')).toBe(false)
      expect(f.send).not.toHaveBeenCalled()
    } finally { await f.unmount() }
  })
})
