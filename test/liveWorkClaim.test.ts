import { describe, expect, it } from 'vitest'
import { ASK_THREAD_CLAIM_NOTE, asksForWork, CLAIM_GRACE_MS, claimsWork, LiveWorkClaim } from '../src/renderer/src/state/liveWorkClaim'

/** Mirrors ConduitTests/LiveWorkClaimTests.swift: keep the lists the same. */
const CLAIMS = [
  // As reported (hermes-conduit issue 5324).
  "I've created the Obsidian note with those dimensions.",
  "Got it, I'll update it.",
  "I've updated the note with the height, you can find it in Obsidian.",
  'I\u2019ve saved that.',
  'Okay, I just added that to the list.',
  "Great. I've gone ahead and sent the message.",
  "I've made the change.",
  'The project note has been updated.',
  'All done.',
  "Sure, I'll add that to the note.",
  "I'll make a note of that."
]
const NOT_CLAIMS = [
  'Shall I create the note?',
  "I've created a plan in my head. Want me to write it down?",
  "I haven't created the note yet.",
  "I can't say I've sent it.",
  "I'll create it once you say yes.",
  "I'll update it if you like.",
  "I've changed my mind about that one.",
  "I've added up the numbers: forty two.",
  'Let me move on to the next question.',
  'The law was changed in 2020.',
  'I made a mistake there, sorry.',
  "I'll add that the weather there tends to turn in October, so a coat is a good idea.",
  'Sure.',
  ''
]

describe('what a live voice says about work', () => {
  it.each(CLAIMS)('claims it: %s', text => expect(claimsWork(text)).toBe(true))
  it.each(NOT_CLAIMS)("doesn't claim it: %s", text => expect(claimsWork(text)).toBe(false))
  it('reads a request apart from thanks and questions about how things stand', () => {
    for (const text of ['Create a note with the dimensions', 'Can you add the height?', 'Forty centimetres high', 'Yes, go ahead']) expect(asksForWork(text)).toBe(true)
    for (const text of ['Thanks!', 'Okay, great.', 'Did you create the note?', 'So is it done?', "What's on it?", ' ']) expect(asksForWork(text)).toBe(false)
  })
})

describe('a claim with nothing behind it', () => {
  const late = CLAIM_GRACE_MS + 1
  const asked = (text = 'Create a note with the dimensions') => {
    const claim = new LiveWorkClaim()
    claim.heard(text, { at: 10_000 })
    return claim
  }

  it('is told once, after the voice had its chance to make the call', () => {
    const claim = asked()
    claim.said("I've created the note.", 11_000)
    expect(claim.take(12_000)).toBe(false)
    expect(claim.take(11_000 + late)).toBe(true)
    expect(claim.take(60_000)).toBe(false)
    claim.said("I've created the note.", 61_000)
    expect(claim.take(61_000 + late)).toBe(false)
  })

  it('stays quiet when the work was handed over, before or after the words', () => {
    const before = asked()
    before.acted('ask_thread', 10_500)
    before.said("I'll create it.", 11_000)
    expect(before.take(11_000 + late)).toBe(false)
    const after = asked()
    after.said("I'll create it.", 11_000)
    after.acted('ask_thread', 13_000)
    expect(after.take(11_000 + late)).toBe(false)
  })

  it('takes a result for the work, but not a lookup', () => {
    const looked = asked()
    looked.acted('recall_memory', 10_500)
    looked.said("I've created the note.", 11_000)
    expect(looked.take(11_000 + late)).toBe(true)
    const told = asked()
    told.acted(undefined, 10_500)
    told.said("I've created the note.", 11_000)
    expect(told.take(11_000 + late)).toBe(false)
  })

  it('lets the voice read out what a reply or the job list says was done', () => {
    for (const tool of ['read_last_reply', 'list_jobs', 'read_chat']) {
      const claim = asked('Read me the last reply')
      claim.acted(tool, 10_500)
      claim.said("I've created the note.", 11_000)
      expect(claim.take(11_000 + late), tool).toBe(false)
    }
  })

  it('lets the voice say again what a result told it', () => {
    const claim = asked()
    claim.acted('ask_thread', 10_500)
    claim.heard('Thanks!', { at: 20_000 })
    claim.said("You're welcome, I've created the note.", 21_000)
    claim.heard('Did you add the height?', { at: 30_000 })
    claim.said("Yes, I've added it.", 31_000)
    expect(claim.take(31_000 + late)).toBe(false)
  })

  it('catches a correction claimed after earlier work really ran', () => {
    const claim = asked()
    claim.acted('ask_thread', 10_500)
    claim.heard('Make it forty centimetres high', { at: 20_000 })
    claim.said("I've updated the note with the height.", 21_000)
    expect(claim.take(21_000 + late)).toBe(true)
  })

  it('still owes the request when the user only asks whether it was done', () => {
    const claim = asked()
    claim.said('Nice idea.', 11_000)
    claim.heard('Did you create it?', { at: 20_000 })
    claim.said("Yes, I've created the note.", 21_000)
    expect(claim.take(21_000 + late)).toBe(true)
  })

  it("doesn't owe words that were said before the call but transcribed after it", () => {
    const claim = new LiveWorkClaim()
    claim.acted('ask_thread', 10_000)
    claim.heard('Create a note', { at: 11_000 })
    claim.said("I'll create it.", 12_000)
    expect(claim.take(12_000 + late)).toBe(false)
    claim.acted('ask_thread', 30_000)
    claim.heard('Create a note', { at: 38_000, saidAt: 29_000 })
    claim.said("I'll create it.", 39_000)
    expect(claim.take(39_000 + late)).toBe(false)
  })

  it('reads one utterance as it grows, judging it whole', () => {
    const claim = new LiveWorkClaim()
    claim.heard('I', { at: 10_000 })
    claim.heard('Is it done?', { at: 10_500, more: true })
    claim.said("Yes, it's done.", 11_000)
    expect(claim.take(11_000 + late)).toBe(false)
  })

  it('waits while the user talks, and lets go once they moved on', () => {
    const claim = asked()
    claim.said("I've created the note.", 11_000)
    claim.heard('and make it blue', { at: 14_000 })
    expect(claim.take(11_000 + late)).toBe(false)
    expect(claim.take(14_000 + late)).toBe(true)
    const dropped = asked()
    dropped.said("I'll create it.", 11_000)
    dropped.heard('Never mind', { at: 12_000 })
    dropped.said('Sure, no problem.', 13_000)
    expect(dropped.take(20_000)).toBe(false)
  })

  it('tells the voice to hand it over or say so, never that it was sent', () => {
    expect(ASK_THREAD_CLAIM_NOTE).toContain('ask_thread when no other fits), with their complete request')
    expect(ASK_THREAD_CLAIM_NOTE).toContain("say plainly that it isn't done")
    expect(ASK_THREAD_CLAIM_NOTE).toContain("don't mention this note")
  })
})
