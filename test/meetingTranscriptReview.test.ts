// @vitest-environment happy-dom
import { act, createElement, type ComponentType } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
let MeetingTranscriptReview: ComponentType
beforeAll(async () => {
  const path = '../src/renderer/src/components/MeetingTranscriptReview.tsx'
  ;({ MeetingTranscriptReview } = await import(/* @vite-ignore */ path))
})
import { settle } from './hookHarness'
const fixture = 'WEBVTT\n\n00:01.000 --> 00:02.000\n<v Jo>Action: ask someone.</v>'
const bytes = (s: string) => new TextEncoder().encode(s).buffer
let teardown: (() => void) | undefined
function setup() {
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  act(() => root.render(createElement(MeetingTranscriptReview)))
  const press = (button: HTMLElement) => act(() => button.click())
  press(host.querySelector('button')!)
  const consent = () => host.querySelector<HTMLInputElement>('input[type=checkbox]')!
  press(consent())
  function choose(name: string, get: () => Promise<ArrayBuffer>, size = 100) {
    const input = host.querySelector<HTMLInputElement>('input[type=file]')!
    Object.defineProperty(input, 'files', { configurable: true, value: [{ name, size, arrayBuffer: get }] })
    act(() => input.dispatchEvent(new Event('change', { bubbles: true })))
  }
  teardown = () => { act(() => root.unmount()); host.remove() }
  return { host, press, consent, choose }
}
afterEach(() => {teardown?.(); teardown = undefined; vi.restoreAllMocks()})
describe('meeting review draft lifetime', () => {
  it('ignores a late local read after withdrawing permission', async () => {
    const { host, press, consent, choose } = setup()
    let reply!: (value: ArrayBuffer) => void
    choose('late.vtt', () => new Promise(resolve => { reply = resolve }))
    press(consent())
    reply(bytes(fixture)); await settle()
    expect(host.textContent).not.toContain('Jo'); expect(host.querySelector('input[type=file]')).toBeNull()
  })
  it('ignores an older file that finishes after its replacement', async () => {
    const { host, choose } = setup()
    let reply!: (value: ArrayBuffer) => void
    choose('old.vtt', () => new Promise(resolve => { reply = resolve }))
    choose('new.vtt', async () => bytes(fixture))
    await settle(); reply(bytes(fixture.replace('Jo', 'Previous Person'))); await settle()
    expect(host.textContent).toContain('new.vtt'); expect(host.textContent).not.toContain('Previous Person')
  })
  it('ignores an outstanding read from a closed and reopened draft', async () => {
    const { host, press, choose } = setup()
    let reply!: (value: ArrayBuffer) => void
    choose('old.vtt', () => new Promise(resolve => { reply = resolve }))
    press([...host.querySelectorAll('button')].find(b => b.textContent === 'Close')!)
    press(host.querySelector('button')!)
    reply(bytes(fixture)); await settle()
    expect(host.textContent).not.toContain('old.vtt'); expect(host.querySelector<HTMLInputElement>('input[type=checkbox]')!.checked).toBe(false)
  })
  it.each([['wrong.txt', 1], ['large.vtt', 1_000_000], ['label\u202eDr.vtt', 100], ['first\nsecond.vtt', 100]] as const)('does not read %s', async (name,size) => {
    const { host, choose } = setup(); const read = vi.fn(async () => bytes(fixture))
    choose(name, read, size); await settle()
    expect(read).not.toHaveBeenCalled(); expect(host.textContent).toContain('Use a UTF-8 WebVTT')
  })
  it('does not attach a late clipboard completion to a revoked draft', async () => {
    const { host, choose, press, consent } = setup()
    let copied!: () => void
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockImplementation(() => new Promise(resolve => { copied = resolve }))
    choose('approved.vtt', async () => bytes(fixture)); await settle()
    const select = host.querySelector('select')!
    act(() => { select.value = 'note'; select.dispatchEvent(new Event('change', { bubbles: true })) })
    press([...host.querySelectorAll('button')].find(b => b.textContent?.startsWith('Review (1)'))!)
    press([...host.querySelectorAll('button')].find(b => b.textContent === 'Copy reviewed notes')!)
    expect(write).toHaveBeenCalledTimes(1)
    press(consent()); copied(); await settle()
    expect(host.textContent).not.toContain('Copied')
    expect(host.textContent).not.toContain('ask someone.')
  })
  it('rejects malformed UTF-8 without showing partial words', async () => {
    const { host, choose } = setup()
    choose('bad.vtt', async () => new Uint8Array([0xff]).buffer); await settle()
    expect(host.textContent).toContain('Use a UTF-8 WebVTT'); expect(host.querySelector('select')).toBeNull()
  })
})
