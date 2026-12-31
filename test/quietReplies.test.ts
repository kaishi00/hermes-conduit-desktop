// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QUIET_REPLY_KEY, QUIET_REPLY_MS, quietReplyUntil, presentChatAlert, isSuccessfulReply, setQuietReplies } from '../src/renderer/src/state/quietReplies'

describe('local pause for successful reply alerts', () => {
  const now=1800000000000
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(now); localStorage.clear() })
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); localStorage.clear() })
  it('never delivers a successful routine while paused; still delivers requests and failures immediately', () => {
    const show = vi.fn(()=>'shown')
    setQuietReplies(true)
    expect(presentChatAlert(isSuccessfulReply({status:'complete'}),show)).toBeNull()
    expect(show).not.toHaveBeenCalled()
    expect(presentChatAlert(isSuccessfulReply({status:'error'}),show)).toBe('shown')
    expect(presentChatAlert(false,show)).toBe('shown')
    vi.setSystemTime(now+QUIET_REPLY_MS)
    expect(presentChatAlert(true,show)).toBe('shown')
  })
  it('never extends the hour or silences user alerts on invalid clock/storage', () => {
    setQuietReplies(true)
    expect(quietReplyUntil(now-1)).toBeNull()
    expect(quietReplyUntil(now+QUIET_REPLY_MS-1)).toBe(now+QUIET_REPLY_MS)
    localStorage.setItem(QUIET_REPLY_KEY, 'Infinity')
    expect(quietReplyUntil()).toBeNull()
    vi.stubGlobal('localStorage', {getItem:()=>{throw Error('denied')},setItem:()=>{throw Error('denied')}})
    expect(quietReplyUntil()).toBeNull()
    expect(setQuietReplies(true)).toBe(false)
  })
  it('a fresh renderer uses the original timestamp instead of granting a fresh hour', async () => {
    setQuietReplies(true)
    vi.setSystemTime(now+40*60*1000)
    vi.resetModules()
    const again=await import('../src/renderer/src/state/quietReplies')
    expect(again.quietReplyUntil()).toBe(now+QUIET_REPLY_MS)
    vi.setSystemTime(now-1000)
    expect(again.quietReplyUntil()).toBeNull()
  })
  it('operates from the actual settings control, follows another window, and expires while open', async () => {
    const path='../src/renderer/src/components/QuietRepliesSetting.tsx'
    const { QuietRepliesSetting }=await import(/* @vite-ignore */ path)
    const rootHost=document.createElement('div'), root=createRoot(rootHost)
    const btn=()=>rootHost.querySelector('button')!
    try {
      await act(async()=>root.render(createElement('dl', null, createElement(QuietRepliesSetting))))
      expect(btn().textContent).toContain('Pause')
      await act(async()=>btn().click())
      expect(btn().textContent).toContain('Resume')
      expect(rootHost.querySelector('[role=status]')?.textContent).toContain('until')
      await act(async()=>btn().click())
      expect(quietReplyUntil()).toBeNull()
      setQuietReplies(true)
      await act(async()=>{window.dispatchEvent(new StorageEvent('storage',{key:QUIET_REPLY_KEY}))})
      expect(btn().textContent).toContain('Resume')
      await act(async()=>{vi.advanceTimersByTime(QUIET_REPLY_MS)})
      expect(btn().textContent).toContain('Pause')
    } finally { await act(async()=>root.unmount()) }
  })
})
