import { beforeAll, describe, expect, it } from 'vitest'
import { hiddenSourcesReader, hidesSource, offeredSources, offersSource, readHiddenSources, writeHiddenSources } from '../src/renderer/src/state/hiddenSources'

beforeAll(() => {
  const store = new Map<string, string>()
  Object.assign(globalThis, {
    localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) }
  })
})

describe('Filter › Sources › Show in Chats', () => {
  it('offers other apps’ sources, never Conduit’s own chats, voice or scheduled runs', () => {
    expect(offersSource('telegram')).toBe(true)
    expect(offersSource('imessage')).toBe(true)
    for (const source of ['chat', 'voice', 'voice_job', 'cron'] as const) expect(offersSource(source)).toBe(false)
    expect(offeredSources(['chat', 'voice', 'telegram'], new Set(['imessage']))).toEqual(['telegram', 'imessage'])
  })

  it('keeps each dashboard’s profile apart, in the filter’s order', () => {
    writeHiddenSources('https://a', 'Default', ['imessage', 'telegram', 'chat'])
    writeHiddenSources('https://b', 'default', ['discord'])
    expect(readHiddenSources('https://a', 'default')).toEqual(['telegram', 'imessage'])
    expect(readHiddenSources('https://b', 'default')).toEqual(['discord'])
    expect(readHiddenSources('https://a', 'coder')).toEqual([])
    const read = hiddenSourcesReader()
    expect([...read('https://a', 'default')]).toEqual(['telegram', 'imessage'])
    writeHiddenSources('https://b', 'default', [])
    expect(readHiddenSources('https://b', 'default')).toEqual([])
  })

  it('spares a pinned chat, a listed wait and a source the filter chose', () => {
    const hidden = new Set(['telegram'] as const)
    expect(hidesSource('telegram', false, false, false, hidden)).toBe(true)
    expect(hidesSource('discord', false, false, false, hidden)).toBe(false)
    expect(hidesSource('telegram', true, false, false, hidden)).toBe(false)
    expect(hidesSource('telegram', false, true, false, hidden)).toBe(false)
    expect(hidesSource('telegram', false, false, true, hidden)).toBe(false)
  })
})
