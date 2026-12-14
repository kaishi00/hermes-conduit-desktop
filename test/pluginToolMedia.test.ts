// @vitest-environment happy-dom
import { act, createElement, Fragment } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { settle } from './hookHarness'
import { $contributions, type Contribution } from '../src/renderer/src/plugins/contributions'
import { $plugins, type PluginRecord } from '../src/renderer/src/plugins/pluginList'
import { claimFor, effectiveCall, ownersFrom, producingCall, scannedItems, setToolOwnerReader, toolMediaClaims, TOOL_MEDIA_RENDERER_AREA, type ProducingCall } from '../src/renderer/src/plugins/toolMedia'
import type { TranscriptItem } from '../src/renderer/src/state/transcript'
import * as toolMediaNs from '../src/renderer/src/plugins/toolMedia'

// Hermes Desktop's tool media renderers: a plugin draws the files its own package's tools made, nothing else.
const user = (key: string, text: string): TranscriptItem => ({ kind: 'user', key, text })
const tool = (key: string, name: string, result: string, args = '{}'): TranscriptItem => ({ kind: 'tool', key, toolId: `call-${key}`, name, status: 'done', result, args })
const reply = (key: string, text: string): TranscriptItem => ({ kind: 'assistant', key, text, streaming: false })
const renderer = (id: string, tools: unknown, render: unknown = () => null): Contribution => ({ id, pluginId: id.split(':')[0]!, source: 'plugin:x', area: TOOL_MEDIA_RENDERER_AREA, data: { tools, render } })
const record = (id: string, packageName?: string): PluginRecord => ({ host: 'h', folder: id, file: { via: 'conduit' }, packageName, enabled: true, state: 'on', id, missing: [], notShown: [] })

describe('the call that made a file', () => {
  it('scans the same list while only the reply streams, and a new one once a tool finishes (issue 1818)', () => {
    const u = user('u1', 'make rain')
    const t = tool('t1', 'sound_fx_generate', '{"path":"/out/a.wav"}')
    const first = scannedItems([u, t, reply('r1', 'MEDIA:')], 'r1', null)
    expect(first).toEqual([u, t])
    // Each streaming frame renews the reply item only: the same list comes back, so the memo doesn't scan again.
    expect(scannedItems([u, t, reply('r1', 'MEDIA:/out/a.wav')], 'r1', first)).toBe(first)
    const done = tool('t2', 'read_file', 'read /out/a.wav')
    const later = scannedItems([u, t, done, reply('r1', 'MEDIA:/out/a.wav')], 'r1', first)
    expect(later).not.toBe(first)
    expect(later).toEqual([u, t, done])
    expect(scannedItems([u, t], 'r9', first)).toBeNull()
    expect(producingCall(later!, null, '/out/a.wav')?.toolName).toBe('sound_fx_generate')
  })

  it('is the earliest successful call whose result names the whole path, up to the reply', () => {
    const items = [
      tool('t1', 'terminal', 'ls: /out/a.wav.bak'),
      tool('t2', 'sound_fx_generate', '{"error":"quota"}'),
      tool('t3', 'sound_fx_generate', '{"path":"/out/a.wav","seconds":3}', '{"prompt":"rain"}'),
      tool('t4', 'read_file', 'read /out/a.wav'),
      reply('r1', 'MEDIA:/out/a.wav')
    ]
    expect(producingCall(items, 'r1', '/out/a.wav')).toEqual({ toolName: 'sound_fx_generate', toolCallId: 'call-t3', args: { prompt: 'rain' }, result: { path: '/out/a.wav', seconds: 3 } })
    expect(producingCall(items, 't2', '/out/a.wav')).toBeNull()
  })

  it('is none for a path the user named first, and Windows paths match in any case and slash', () => {
    expect(producingCall([user('u1', 'make /out/a.wav'), tool('t1', 'sound_fx_generate', '/out/a.wav'), reply('r1', '')], 'r1', '/out/a.wav')).toBeNull()
    expect(producingCall([tool('t1', 'gen', 'saved C:\\Out\\A.png'), reply('r1', '')], 'r1', 'c:/out/a.png')?.toolName).toBe('gen')
  })

  it('reads the tool behind the deferred-tool bridge', () => {
    const call: ProducingCall = { toolName: 'tool_call', toolCallId: 'x', args: { calls: '[{"name":"meshy_generate","arguments":"{\\"prompt\\":\\"cat\\"}"}]' }, result: {} }
    expect(effectiveCall(call)).toMatchObject({ toolName: 'meshy_generate', args: { prompt: 'cat' } })
    expect(effectiveCall({ ...call, args: { calls: [{ name: 'a' }, { name: 'b' }] } }).toolName).toBe('tool_call')
  })
})

describe('a claim on a tool', () => {
  const owners = ownersFrom({ plugins: [{ key: 'sound-fx', name: 'Sound FX', install_dir: '/h/plugins/sound-fx', tools: ['sound_fx_generate'] }, { key: 'meshy', name: 'meshy', tools: ['mcp__meshy__make'] }, { key: 'none', name: 'none', tools: [] }] })
  const packages: Record<string, string> = { sound: 'sound-fx', mesh: 'meshy' }
  const packageOf = (id: string) => packages[id] ?? null

  it('counts only for the desktop half of the package that registered the tool, a wildcard included', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const claims = toolMediaClaims([renderer('thief:r', ['sound_fx_generate']), renderer('sound:r', ['sound_fx_generate']), renderer('mesh:r', ['mcp__meshy__*']), renderer('solo:r', ['text_to_speech'])])
    expect(claimFor(claims, 'sound_fx_generate', owners, packageOf)?.key).toBe('sound:r')
    expect(claimFor(claims, 'mcp__meshy__make', owners, packageOf)?.key).toBe('mesh:r')
    expect(claimFor(claims, 'text_to_speech', owners, packageOf)).toBeNull()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('[plugin thief]'))
    warn.mockRestore()
  })

  it('warns once for a claim on a tool no package registered, but only once the owners are read', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const claims = toolMediaClaims([renderer('core:r', ['web_search'])])
    expect(claimFor(claims, 'web_search', [], packageOf, false)).toBeNull()
    expect(warn).not.toHaveBeenCalled()
    expect(claimFor(claims, 'web_search', owners, packageOf)).toBeNull()
    expect(claimFor(claims, 'web_search', owners, packageOf)).toBeNull()
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('no package registered'))
    warn.mockRestore()
  })

  it('skips renderers with no render or no tools', () => {
    expect(toolMediaClaims([renderer('a:r', 'sound_fx_generate'), renderer('b:r', ['x'], 'no'), renderer('c:r', [7])])).toEqual([])
  })
})

describe('a reply’s file drawn by its plugin', () => {
  // The media chat's memo keys (session and profile, Transcript.tsx) have no test here on purpose: this harness redraws
  // the reply row on every render, so a stale chat object is not observable; the keys matter for a reply that memo-skips.
  let root: Root
  let element: HTMLElement
  beforeEach(() => {
    ;(window as unknown as { conduit: unknown }).conduit = {}
    element = document.createElement('div')
    document.body.append(element)
    root = createRoot(element)
    setToolOwnerReader(async () => ({ plugins: [{ key: 'sound-fx', name: 'sound-fx', tools: ['sound_fx_generate'] }] }))
    $plugins.set([record('sound', 'sound-fx'), record('solo')])
  })
  afterEach(() => {
    act(() => root.unmount())
    element.remove()
    act(() => $contributions.set([]))
    $plugins.set([])
  })

  async function show(items: TranscriptItem[], text: string) {
    const transcript = '../src/renderer/src/components/Transcript'
    const media = '../src/renderer/src/components/PluginToolMedia'
    const { Reply } = (await import(/* @vite-ignore */ transcript)) as { Reply: unknown }
    const { MediaPlace, ReplyItemKey } = (await import(/* @vite-ignore */ media)) as { MediaPlace: React.Context<unknown>; ReplyItemKey: React.Context<unknown> }
    act(() =>
      root.render(
        createElement(MediaPlace.Provider, { value: { current: { items, sessionId: 's-1' } } }, createElement(ReplyItemKey.Provider, { value: 'r1' }, createElement(Reply as never, { text } as never)))
      )
    )
    await settle()
    await act(async () => void (await new Promise(done => setTimeout(done, 0))))
    await settle()
  }

  it('hands the file, the call and the built-in card to the owning plugin', async () => {
    const seen: Record<string, unknown>[] = []
    act(() => $contributions.set([renderer('sound:card', ['sound_fx_generate'], (props: Record<string, unknown>) => (seen.push(props), createElement('b', { className: 'sound-card' }, 'Rain')))]))
    await show([tool('t1', 'sound_fx_generate', '{"path":"/out/rain.wav"}', '{"prompt":"rain"}'), reply('r1', '')], 'Here:\n\nMEDIA:/out/rain.wav')
    expect(element.querySelector('[data-plugin-tool-media="sound:card"] .sound-card')?.textContent).toBe('Rain')
    const props = seen.at(-1)!
    expect(props).toMatchObject({ toolName: 'sound_fx_generate', toolCallId: 'call-t1', args: { prompt: 'rain' }, sessionId: 's-1' })
    expect(props.file).toMatchObject({ path: '/out/rain.wav', name: 'rain.wav', kind: 'audio', mime: 'audio/wav' })
    expect(props.fallback).toBeTruthy()
  })

  it('keeps the built-in card for another tool’s file, a standalone plugin’s claim, a null render and a throw', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    act(() => $contributions.set([renderer('solo:card', ['sound_fx_generate'], () => createElement('b', null, 'solo'))]))
    await show([tool('t1', 'sound_fx_generate', '/out/rain.wav'), reply('r1', '')], 'MEDIA:/out/rain.wav')
    expect(element.querySelector('[data-plugin-tool-media]')).toBeNull()
    expect(element.querySelector('.file-card')).not.toBeNull()
    act(() => $contributions.set([renderer('sound:card', ['sound_fx_generate'], () => null)]))
    await settle()
    expect(element.querySelector('.file-card')).not.toBeNull()
    act(() => $contributions.set([renderer('sound:card', ['sound_fx_generate'], () => false)]))
    await settle()
    expect(element.querySelector('.file-card')).not.toBeNull()
    act(() => $contributions.set([renderer('sound:card', ['sound_fx_generate'], () => { throw new Error('nope') })]))
    await settle()
    expect(element.querySelector('.file-card')).not.toBeNull()
    await show([tool('t1', 'terminal', '/out/rain.wav'), reply('r1', '')], 'MEDIA:/out/rain.wav')
    expect(element.querySelector('[data-plugin-tool-media]')).toBeNull()
    quiet.mockRestore()
    warn.mockRestore()
  })

  it('keeps the card when the renderer draws nothing at all, a zero, an empty list or an empty fragment (issue 1564)', async () => {
    act(() => $contributions.set([renderer('sound:card', ['sound_fx_generate'], () => 0)]))
    await show([tool('t1', 'sound_fx_generate', '/out/rain.wav'), reply('r1', '')], 'MEDIA:/out/rain.wav')
    expect(element.querySelector('.file-card')).not.toBeNull()
    expect(element.querySelector('[data-plugin-tool-media]')?.textContent).not.toBe('0')
    act(() => $contributions.set([renderer('sound:card', ['sound_fx_generate'], () => [])]))
    await settle()
    expect(element.querySelector('.file-card')).not.toBeNull()
    act(() => $contributions.set([renderer('sound:card', ['sound_fx_generate'], () => createElement(Fragment, null))]))
    await settle()
    expect(element.querySelector('.file-card')).not.toBeNull()
    // A drawn node still stands in the card's place.
    act(() => $contributions.set([renderer('sound:card', ['sound_fx_generate'], () => createElement(Fragment, null, createElement('b', { className: 'spectrum' }, 'Rain')))]))
    await settle()
    expect(element.querySelector('[data-plugin-tool-media="sound:card"] .spectrum')?.textContent).toBe('Rain')
    expect(element.querySelector('.file-card')).toBeNull()
  })

  it('looks again for the call behind a file when the chat’s rows change (issue 1564)', async () => {
    const seen: Record<string, unknown>[] = []
    act(() => $contributions.set([renderer('sound:card', ['sound_fx_generate'], (props: Record<string, unknown>) => (seen.push(props), createElement('b', { className: 'sound-card' }, 'Rain')))]))
    await show([tool('t1', 'sound_fx_generate', '{"path":"/out/rain.wav","seconds":3}'), reply('r1', 'One.')], 'One.\n\nMEDIA:/out/rain.wav')
    expect(seen.at(-1)?.result).toMatchObject({ seconds: 3 })
    // The reply's words and a newer call both arrive: the producer is looked for again, not held from the first draw.
    await show([tool('t1', 'sound_fx_generate', '{"path":"/out/rain.wav","seconds":4}'), reply('r1', 'Two.')], 'Two.\n\nMEDIA:/out/rain.wav')
    expect(seen.at(-1)?.result).toMatchObject({ seconds: 4 })
  })

  it('draws a claimed picture on its own, the pictures before it still one mosaic', async () => {
    const items = [tool('t1', 'terminal', '/out/a.png /out/b.png /out/d.png'), tool('t2', 'sound_fx_generate', '/out/c.png'), reply('r1', '')]
    const text = 'MEDIA:/out/a.png\nMEDIA:/out/b.png\nMEDIA:/out/c.png\nMEDIA:/out/d.png'
    await show(items, text)
    expect(element.querySelectorAll('.reply-mosaic')).toHaveLength(1)
    act(() => $contributions.set([renderer('sound:card', ['sound_fx_generate'], () => createElement('b', { className: 'spectrum' }, 'c'))]))
    await show(items, text)
    expect(element.querySelector('[data-plugin-tool-media="sound:card"] .spectrum')).not.toBeNull()
    const mosaics = element.querySelectorAll('.reply-mosaic')
    expect(mosaics).toHaveLength(1)
    expect(mosaics[0]!.compareDocumentPosition(element.querySelector('[data-plugin-tool-media]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('looks each picture’s claim up once while the reply streams (issue 1832)', async () => {
    const scan = vi.spyOn(toolMediaNs, 'producingCall')
    const made = tool('t1', 'sound_fx_generate', '/out/b.png')
    act(() => $contributions.set([renderer('sound:card', ['sound_fx_generate'], () => createElement('b', { className: 'spectrum' }, 'b'))]))
    await show([made, reply('r1', '')], 'MEDIA:/out/a.png\nMEDIA:/out/b.png')
    const first = scan.mock.calls.length
    expect(first).toBeGreaterThan(0)
    expect(element.querySelector('[data-plugin-tool-media="sound:card"] .spectrum')).not.toBeNull()
    // A streaming frame renews the reply and hands a fresh paths array with the same pictures: the scan waits.
    await show([made, reply('r1', 'One.')], 'MEDIA:/out/a.png\nMEDIA:/out/b.png\n\nOne.')
    expect(scan.mock.calls.length).toBe(first)
    scan.mockRestore()
  })
})
