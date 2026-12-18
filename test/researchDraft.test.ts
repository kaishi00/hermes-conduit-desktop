import { describe, expect, it } from 'vitest'
import { researchBrief, researchLinks, researchTarget } from '../src/renderer/src/state/researchDraft'

describe('research draft', () => {
  it('requires both a question and an editable plan and asks for evidence next to claims', () => {
    expect(researchBrief({ question: 'Why?', plan: 'Verify competing explanations', scope: 'web', links: '' })).toMatch(/Verify competing explanations[\s\S]+Cite claims inline/)
    expect(researchBrief({ question: '  ', plan: 'verify', scope: 'web', links: '' })).toBeNull()
    expect(researchBrief({ question: 'Why?', plan: '', scope: 'web', links: '' })).toBeNull()
  })
  it('requires accepted sources for links-only mode and states the precise limit', () => {
    const request = { question: 'Why?', plan: 'Find primary sources', scope: 'provided' as const }
    expect(researchBrief({ ...request, links: '' })).toBeNull()
    expect(researchBrief({ ...request, links: 'https://example.com/' })).toMatch(/Do not follow other links or use search/)
  })
  it('rejects unsafe schemes, credentials, local addresses, malformed URLs, and oversized lists', () => {
    for (const bad of ['javascript:alert(1)', 'http://example.com', 'https://user:pass@example.com', 'https://127.0.0.1', 'https://print.local/', 'https://host.internal./', 'https://localhost', 'https://', 'https://example.org:3333', 'https://example.com/<bad>']) expect(researchLinks(bad)).toBeNull()
    expect(researchLinks(Array.from({ length: 9 }, (_, i) => `https://example.com/${i}`).join(' '))).toBeNull()
    expect(researchLinks('https://EXAMPLE.com/a#anchor\nhttps://example.com/a')).toEqual(['https://example.com/a'])
  })
})


it('keeps a pinned default chat on its own dashboard even when All offers only Atlas', () => {
  const pinned = researchTarget('https://one.example', undefined)
  expect(pinned.profile ?? 'atlas').toBe('default')
  expect(pinned.scope).toBe(researchTarget('https://one.example', 'default').scope)
  expect(pinned.scope).not.toBe(researchTarget('https://one.example', 'atlas').scope)
  expect(pinned.scope).not.toBe(researchTarget('https://two.example', undefined).scope)
})
