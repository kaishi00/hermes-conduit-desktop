import { describe, expect, it } from 'vitest'
import { formattedJSON, mcpAdded, newMcpDraft, showingJSON } from '../src/renderer/src/state/mcpAdd'

describe('Add MCP Server', () => {
  it('adds a server reached by address, with its bearer token apart from the config', () => {
    const draft = { ...newMcpDraft(), name: ' docs ', url: ' https://example.com/mcp ', signIn: 'token' as const, token: ' abc ' }
    expect(mcpAdded(draft)).toEqual({ name: 'docs', config: { url: 'https://example.com/mcp' }, bearer_token: 'abc' })
  })

  it('asks for a name, a target and a token', () => {
    expect(() => mcpAdded({ ...newMcpDraft(), url: 'https://x' })).toThrow('Give the server a name.')
    expect(() => mcpAdded({ ...newMcpDraft(), name: 'a' })).toThrow('Give the server an address or a command.')
    expect(() => mcpAdded({ ...newMcpDraft(), name: 'a', url: 'https://x', signIn: 'token' })).toThrow(/token/)
  })

  it('adds a command with one argument per line, blanks dropped', () => {
    const draft = { ...newMcpDraft(), name: 'fs', reach: 'command' as const, command: 'npx', args: '-y\n\n @scope/server \n/tmp' }
    expect(mcpAdded(draft)).toEqual({ name: 'fs', config: { command: 'npx', args: ['-y', '@scope/server', '/tmp'] } })
  })

  it('keeps what the JSON adds when the form goes back and forth', () => {
    let draft = showingJSON({ ...newMcpDraft(), name: 'fs', reach: 'command', command: 'npx', args: 'srv\n8080' }, true)
    expect(JSON.parse(draft.json)).toEqual({ command: 'npx', args: ['srv', '8080'] })
    draft = { ...draft, json: JSON.stringify({ command: 'npx', args: ['srv', 8080], env: { A: '1' } }) }
    draft = showingJSON(draft, false)
    expect(draft.reach).toBe('command')
    expect(draft.args).toBe('srv\n8080')
    // Untouched arguments keep their own values; the env stays.
    expect(mcpAdded(draft).config).toEqual({ command: 'npx', args: ['srv', 8080], env: { A: '1' } })
    expect(mcpAdded({ ...draft, command: 'uvx' }).config).toEqual({ command: 'uvx', args: ['srv', 8080], env: { A: '1' } })
  })

  it('moves between an address and a command from the JSON, and the token stays with the form', () => {
    let draft = showingJSON({ ...newMcpDraft(), name: 'a' }, true)
    draft = { ...draft, json: '{"url": "https://x", "headers": {"Authorization": "Bearer t"}}' }
    expect(mcpAdded({ ...draft, signIn: 'token' })).toEqual({ name: 'a', config: { url: 'https://x', headers: { Authorization: 'Bearer t' } } })
    expect(showingJSON(draft, false).reach).toBe('address')
  })

  it('keeps the JSON open with what is wrong', () => {
    const draft = { ...showingJSON(newMcpDraft(), true), json: '{nope' }
    expect(() => showingJSON(draft, false)).toThrow('That isn’t valid JSON.')
    expect(() => formattedJSON({ ...draft, json: '[1]' })).toThrow(/one JSON object/)
    expect(formattedJSON({ ...draft, json: '{"url":"x"}' }).json).toBe('{\n  "url": "x"\n}')
  })
})
