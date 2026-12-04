import { describe, expect, it } from 'vitest'
import { saveDoItBot, savedDoItBot } from '../src/renderer/src/state/pulseDoItBot'

const memory = () => {
  const map = new Map<string, string>()
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
    map
  }
}

describe('Settings > Pulse > Do it’s bot (issue 3827)', () => {
  it('is kept per dashboard, its key ending with the address so Edit Connection moves it', () => {
    const storage = memory()
    expect(savedDoItBot('https://one.example', storage)).toBeNull()
    saveDoItBot('atlas', 'https://one.example', storage)
    expect(savedDoItBot('https://one.example', storage)).toBe('atlas')
    expect(savedDoItBot('https://two.example', storage)).toBeNull()
    expect([...storage.map.keys()]).toEqual(['conduit.pulseDoItBot.v1.https://one.example'])
    saveDoItBot(null, 'https://one.example', storage)
    expect(savedDoItBot('https://one.example', storage)).toBeNull()
    // No dashboard open yet: nothing kept or read.
    saveDoItBot('atlas', '', storage)
    expect(storage.map.size).toBe(0)
  })
})
