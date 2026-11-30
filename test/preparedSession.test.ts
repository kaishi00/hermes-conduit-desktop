import { describe, expect, it } from 'vitest'
import { PreparedSession, preparedKey } from '../src/renderer/src/state/preparedSession'

const settle = () => new Promise(resolve => setTimeout(resolve, 0))

function host() {
  const calls: { method: string; params: Record<string, unknown> }[] = []
  let next = 0
  const rpc = async (method: string, params: Record<string, unknown>) => {
    calls.push({ method, params })
    return method === 'session.create' ? { session_id: `s${++next}` } : { closed: true }
  }
  return { calls, rpc }
}

describe("a new chat's session made ahead", () => {
  it('keys the create params whatever order they were set in', () => {
    expect(preparedKey({ profile: 'p', cwd: '/a' })).toBe(preparedKey({ cwd: '/a', profile: 'p' }))
    expect(preparedKey({ profile: 'p', model: 'a' })).not.toBe(preparedKey({ profile: 'p', model: 'b' }))
  })

  it('is made once for the same params and names its session when made', async () => {
    const { calls, rpc } = host()
    const ahead = new PreparedSession<{ session_id: string }>(rpc)
    const made: string[] = []
    ahead.prepare({ profile: 'p' }, sid => made.push(sid))
    ahead.prepare({ profile: 'p' }, sid => made.push(sid))
    await settle()
    expect(calls.map(c => c.method)).toEqual(['session.create'])
    expect(made).toEqual(['s1'])
    expect(ahead.sid).toBe('s1')
  })

  it("goes to the first send with the same params, so that send doesn't create another", async () => {
    const { calls, rpc } = host()
    const ahead = new PreparedSession<{ session_id: string }>(rpc)
    ahead.prepare({ profile: 'p', cwd: '/a' }, () => {})
    const taken = ahead.take(preparedKey({ cwd: '/a', profile: 'p' }))
    expect(await taken).toEqual({ session_id: 's1' })
    expect(ahead.key).toBeNull()
    await settle()
    expect(calls.map(c => c.method)).toEqual(['session.create'])
  })

  it('is closed, in its profile, when the send would make another (a model picked since)', async () => {
    const { calls, rpc } = host()
    const ahead = new PreparedSession<{ session_id: string }>(rpc)
    ahead.prepare({ profile: 'p', model: 'a' }, () => {})
    expect(ahead.take(preparedKey({ profile: 'p', model: 'b' }))).toBeNull()
    await settle()
    expect(calls).toEqual([
      { method: 'session.create', params: { profile: 'p', model: 'a' } },
      { method: 'session.close', params: { session_id: 's1', profile: 'p' } }
    ])
  })

  it('closes the one it held when made again for other params, and only the new one counts', async () => {
    const { calls, rpc } = host()
    const ahead = new PreparedSession<{ session_id: string }>(rpc)
    const made: string[] = []
    ahead.prepare({ model: 'a' }, sid => made.push(sid))
    ahead.prepare({ model: 'b' }, sid => made.push(sid))
    await settle()
    expect(made).toEqual(['s2'])
    expect(calls.filter(c => c.method === 'session.close').map(c => c.params.session_id)).toEqual(['s1'])
  })

  it('closes on leaving, and lets go without a call when the connection went', async () => {
    const { calls, rpc } = host()
    const ahead = new PreparedSession<{ session_id: string }>(rpc)
    ahead.prepare({}, () => {})
    ahead.drop()
    await settle()
    expect(calls.map(c => c.method)).toEqual(['session.create', 'session.close'])
    ahead.prepare({}, () => {})
    ahead.forget()
    await settle()
    expect(calls.map(c => c.method)).toEqual(['session.create', 'session.close', 'session.create'])
  })

  it("leaves a send to make its own when the create ahead failed", async () => {
    const ahead = new PreparedSession<{ session_id: string }>(async () => {
      throw new Error('refused')
    })
    ahead.prepare({}, () => {})
    expect(await ahead.take(preparedKey({}))).toBeNull()
  })
})
