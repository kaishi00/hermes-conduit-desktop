import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * The claim that hands a New Chat's draft and sends to the chat Hermes named is set in App, and mounted Composer tests
 * cannot reach it: they pass the claim in by hand. This pin keeps the wiring honest — it is set from the created id, in
 * all three places a chat is made, and never from the send-time profile (desktop#1130's review).
 */
const app = () => readFileSync(join(__dirname, '../src/renderer/src/App.tsx'), 'utf8')

describe('the App-side draft claim (desktop#1130)', () => {
  it('sets the claim from the id Hermes created, for composer sends, link sends and Canvas', () => {
    const source = app()
    const claimLines = source.split('\n').filter(line => line.includes('setDraftClaim('))
    const creating = claimLines.filter(line => line.trim() === 'setDraftClaim({ id: created })')
    expect(creating).toHaveLength(3)
    // The only other call drops the claim, and never names a key of its own.
    expect(claimLines.filter(line => line.trim() !== 'setDraftClaim({ id: created })')).toEqual(['    if (draftClaim) setDraftClaim(null)'])
  })

  it('never carries a send-time profile into the claim', () => {
    expect(app()).not.toMatch(/setDraftClaim\([^)]*profile/)
  })
})
