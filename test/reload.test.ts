import { describe, expect, it } from 'vitest'
import { mcpReloadFailure, reloadMcp, reloadSkills } from '../src/renderer/src/state/reload'
import { GatewayError } from '../src/renderer/src/gateway'

const recorder = (answer: unknown) => {
  const calls: [string, Record<string, unknown> | undefined][] = []
  const rpc = async <T,>(method: string, params?: Record<string, unknown>): Promise<T> => {
    calls.push([method, params])
    return answer as T
  }
  return { calls, rpc }
}

describe('/reload-mcp (issue 987)', () => {
  it('asks first when bare, and says how to go ahead', async () => {
    const { calls, rpc } = recorder({ status: 'confirm_required', message: 'Reloading MCP refreshes every chat of this profile.' })
    const note = await reloadMcp(rpc, 's1', undefined, true, '')
    expect(calls).toEqual([['reload.mcp', { session_id: 's1' }]])
    expect(note).toBe('Reloading MCP refreshes every chat of this profile.\nSend /reload-mcp now to reload.')
  })

  it("keeps the dashboard's own words when they already say what to send", async () => {
    const message = '⚠️  /reload-mcp invalidates the prompt cache. Reply `/reload-mcp now` to proceed.'
    const { rpc } = recorder({ status: 'confirm_required', message })
    expect(await reloadMcp(rpc, 's1', undefined, false, '')).toBe(message)
  })

  it('names no profile on hermes dashboard, whose contract refuses it, and sends always there', async () => {
    const { calls, rpc } = recorder({ status: 'reloaded' })
    const note = await reloadMcp(rpc, 's1', 'furina', false, ' Always ')
    expect(calls).toEqual([['reload.mcp', { session_id: 's1', confirm: true, always: true }]])
    expect(note).toBe('MCP servers reloaded.')
  })

  it("names the chat's profile on the Webapp's listener, which refuses always", async () => {
    const { calls, rpc } = recorder({ status: 'reloaded', message: 'Reloaded 2 servers.' })
    const note = await reloadMcp(rpc, 's1', 'furina', true, 'always')
    expect(calls).toEqual([['reload.mcp', { session_id: 's1', confirm: true, profile: 'furina' }]])
    expect(note).toBe('Reloaded 2 servers.')
  })

  it('says when the chat takes the change only after its reply, as the listener defers it', async () => {
    const { rpc } = recorder({ status: 'reloaded', session: 'busy', message: null })
    expect(await reloadMcp(rpc, 's1', 'furina', true, 'now')).toBe('MCP servers reloaded. This chat takes the change once its reply finishes.')
  })

  it("names the servers that didn't connect under a reload that applied (hermes-conduit issue 3695)", async () => {
    const { rpc } = recorder({ status: 'reloaded', unavailable: ['github', ' ', 'linear '] })
    expect(await reloadMcp(rpc, 's1', undefined, false, 'now')).toBe("MCP servers reloaded.\nThese MCP servers didn't connect: github, linear")
    const said = recorder({ status: 'reloaded', message: 'Reloaded 2 servers.', unavailable: ['jira'] })
    expect(await reloadMcp(said.rpc, 's1', undefined, false, 'now')).toBe("Reloaded 2 servers.\nThese MCP servers didn't connect: jira")
    const none = recorder({ status: 'reloaded', unavailable: [] })
    expect(await reloadMcp(none.rpc, 's1', undefined, false, 'now')).toBe('MCP servers reloaded.')
  })

  it("names the servers that didn't connect when nothing reloaded", () => {
    const refusal = new GatewayError('mcp_servers_unavailable', 4001, 'mcp_servers_unavailable', 'did not connect: github, linear')
    expect(mcpReloadFailure(refusal)).toBe("Nothing reloaded: these MCP servers didn't connect: github, linear")
    expect(mcpReloadFailure(new GatewayError('boom', 5000))).toBeNull()
  })
})

describe('/reload-skills', () => {
  it("is skills.reload for the chat, with Hermes' words", async () => {
    const { calls, rpc } = recorder({ output: 'Added: deploy-notes' })
    expect(await reloadSkills(rpc, 's1', 'furina')).toBe('Added: deploy-notes')
    expect(calls).toEqual([['skills.reload', { session_id: 's1', profile: 'furina' }]])
  })

  it('says so when Hermes printed nothing', async () => {
    const { rpc } = recorder({})
    expect(await reloadSkills(rpc, 's1', undefined)).toBe('Skills reloaded.')
  })
})
