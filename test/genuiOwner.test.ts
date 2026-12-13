import { describe, expect, it } from 'vitest'
import { assistantReferencesBoard, genuiFocus, sameGenuiFocus, genuiRequest, historyReferencesBoard, readGenuiHistory } from '../src/main/genuiOwner'
const board = '1234abcd'
const directive = `::blocks{id="${board}"}`
const host = 'https://fixture.invalid'
const request = { host, profile: 'default', conversation: '20261209_140000_abcd', board, token: '12345678-1234-1234-1234-123456789abc' }
describe('GenUI drawing owner', () => {
  it('accepts only the exact focused tuple from the shown host', () => {
    const tuple = { host, profile: 'default', conversation: request.conversation }
    expect(genuiFocus(tuple, host)).toEqual(tuple)
    expect(genuiFocus({ ...tuple, board }, host)).toBeNull()
    expect(genuiFocus(tuple, 'https://other.invalid')).toBeNull()
    expect(sameGenuiFocus(tuple, request)).toBe(true)
    expect(sameGenuiFocus(tuple, { ...tuple, profile: 'beta' })).toBe(false)
    expect(sameGenuiFocus(tuple, { ...tuple, conversation: 'another' })).toBe(false)
    expect(sameGenuiFocus(tuple, { ...tuple, host: 'https://other.invalid' })).toBe(false)
  })
  it.each(['current', '', 'default&profile=beta', 'DEFAULT', 'default\n'])('rejects implicit or malformed profile %j in focus and open', profile => {
    expect(genuiFocus({ host, profile, conversation: request.conversation }, host)).toBeNull()
    expect(genuiRequest({ ...request, profile }, host)).toBeNull()
  })
  it('copies only the exact owner fields', () => expect(genuiRequest(request, host)).toEqual(request))
  it.each([null, {}, [], { ...request, host: 'https://other.invalid' }, { ...request, profile: 'default&profile=other' }, { ...request, conversation: '../secret' }, { ...request, board: '1234ABCD' }, { ...request, token: 'short' }, { ...request, url: host }])('rejects an invalid owner %#', value => expect(genuiRequest(value, host)).toBeNull())
  it('does not accept a missing owning host', () => expect(genuiRequest(request, null)).toBeNull())
  it.each([directive, `Here is the board.\n${directive}`, `Here is the board.\n\n${directive}\n\nDone.`, `::blocks{ id="${board}" }`])('accepts a plain standalone directive %#', text => expect(assistantReferencesBoard(text, board)).toBe(true))
  it.each([`\`${directive}\``, `\`\`\`md\n${directive}\n\`\`\``, `> ${directive}`, `| A |\n| --- |\n| ${directive} |`, `\\${directive}`, `Example ${directive}`, `- ${directive}`, `**${directive}**`, `[${directive}](https://example.com)`, `<div>\n${directive}\n</div>`, `::blocks{id="${board}" id="${board}"}`, `::blocks{id="${board}" version="1"}`, `::blocks{id="00000000"}`, `$$\n${directive}\n$$`])('does not authorize examples or mismatches %#', text => expect(assistantReferencesBoard(text, board)).toBe(false))
  it('only uses assistant messages, not tool or user messages', () => {
    expect(historyReferencesBoard({ messages: [{ role: 'user', content: directive }, { role: 'tool', text: directive }] }, board)).toBe(false)
    expect(historyReferencesBoard({ messages: [{ role: 'assistant', content: directive }] }, board)).toBe(true)
  })
  it('rejects unexpected history shapes and excessive rows', () => {
    expect(historyReferencesBoard({ messages: Array(101).fill({ role: 'assistant', text: directive }) }, board)).toBe(false)
    expect(historyReferencesBoard({ rows: [{ role: 'assistant', text: directive }] }, board)).toBe(false)
  })
  it('reads bounded JSON history', async () => {
    const response = new Response(JSON.stringify({ messages: [] }), { headers: { 'content-type': 'application/json' } })
    await expect(readGenuiHistory(response)).resolves.toEqual({ messages: [] })
  })
  it.each([302, 401, 403, 404])('rejects status %s', async status => {
    await expect(readGenuiHistory(new Response('{}', { status, headers: { 'content-type': 'application/json' } }))).rejects.toThrow('GenUI page unavailable')
  })
  it('rejects HTML, invalid JSON, and oversized history', async () => {
    await expect(readGenuiHistory(new Response('<html/>', { headers: { 'content-type': 'text/html' } }))).rejects.toThrow()
    await expect(readGenuiHistory(new Response('invalid', { headers: { 'content-type': 'application/json' } }))).rejects.toThrow()
    await expect(readGenuiHistory(new Response('x'.repeat(4_000_001), { headers: { 'content-type': 'application/json' } }))).rejects.toThrow()
  })
})
