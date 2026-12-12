import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  beginCompressing,
  compactionEdge,
  compressChat,
  compressionAlreadyRunning,
  compressionNote,
  hermesCompressed,
  hermesCompressedSession,
  hermesCompressing,
  isCompressing
} from '../src/renderer/src/state/compress'
import { GatewayError } from '../src/renderer/src/gateway'
import { isMissingMethod as missingMethod } from '../src/renderer/src/state/missingMethod'
import { rpcTimeoutMs } from '../src/main/connection'

const recorder = () => {
  const calls: [string, Record<string, unknown> | undefined][] = []
  const rpc = async <T,>(method: string, params?: Record<string, unknown>): Promise<T> => {
    calls.push([method, params])
    return { status: 'compressed' } as T
  }
  const http = async <T,>(): Promise<T> => ({ runtime_revision: 7, runtime_generation: 3 }) as T
  return { calls, rpc, http }
}

describe('/compress', () => {
  it('is a compress mutation on the Webapp, which refuses it through slash.exec', async () => {
    const { calls, rpc, http } = recorder()
    await compressChat(rpc, http, 's1', 'furina', true, '  here 4 ')
    expect(calls).toHaveLength(1)
    const [method, params] = calls[0]!
    expect(method).toBe('session.mutate')
    expect(params).toMatchObject({ session_id: 's1', operation: 'compress', payload: { focus: 'here 4' }, expected_revision: 7, expected_generation: 3, profile: 'furina' })
  })

  it('sends no focus when nothing followed the command', async () => {
    const { calls, rpc, http } = recorder()
    await compressChat(rpc, http, 's1', undefined, true, '')
    expect(calls[0]![1]!.payload).toEqual({})
  })

  it('is session.compress on the older gateway', async () => {
    const { calls, rpc, http } = recorder()
    await compressChat(rpc, http, 's1', 'work', false, 'the deploy')
    expect(calls).toEqual([['session.compress', { session_id: 's1', focus_topic: 'the deploy', profile: 'work' }]])
  })

  it('goes again as the mutation when the Webapp wasn’t known yet to be the authority', async () => {
    const { calls, http } = recorder()
    const rpc = async <T,>(method: string, params?: Record<string, unknown>): Promise<T> => {
      calls.push([method, params])
      if (method === 'session.compress') throw Object.assign(new Error('unknown method: session.compress'), { code: -32601 })
      return { status: 'compressed' } as T
    }
    await compressChat(rpc, http, 's1', undefined, false, 'focus')
    expect(calls.map(([method]) => method)).toEqual(['session.compress', 'session.mutate'])
    expect(calls[1]![1]).toMatchObject({ operation: 'compress', payload: { focus: 'focus' } })
  })

  it('leaves a gateway with neither route to slash.exec', async () => {
    const { http } = recorder()
    const methods: string[] = []
    const rpc = async <T,>(method: string): Promise<T> => {
      methods.push(method)
      throw Object.assign(new Error(`unknown method: ${method}`), { code: -32601 })
    }
    const refusal = await compressChat(rpc, http, 's1', undefined, false, '').catch(e => e)
    expect(methods).toEqual(['session.compress', 'session.mutate'])
    expect(missingMethod(refusal)).toBe(true)
  })

  it('keeps any other refusal of session.compress', async () => {
    const { http } = recorder()
    const rpc = async <T,>(): Promise<T> => {
      throw Object.assign(new Error('session_busy'), { code: 4009 })
    }
    await expect(compressChat(rpc, http, 's1', undefined, false, '')).rejects.toThrow('session_busy')
  })

  it('goes back to slash.exec only for a gateway without the method', () => {
    expect(missingMethod(Object.assign(new Error('unknown method: session.compress'), { code: -32601 }))).toBe(true)
    expect(missingMethod(new Error('method not found'))).toBe(true)
    // Worded without a code, as older gateways answer.
    expect(missingMethod(new Error('no such method: session.compress'))).toBe(true)
    expect(missingMethod(new Error('unknown method'))).toBe(true)
    expect(missingMethod(Object.assign(new Error('unsupported_command'), { code: 4001 }))).toBe(false)
    expect(missingMethod(new Error('request timed out'))).toBe(false)
  })

  it('waits as long as Hermes’ own clients for the summary', () => {
    expect(rpcTimeoutMs('session.compress', {})).toBe(660_000)
    expect(rpcTimeoutMs('session.mutate', { operation: 'compress' })).toBe(660_000)
    expect(rpcTimeoutMs('session.mutate', { operation: 'model' })).toBe(120_000)
    expect(rpcTimeoutMs('slash.exec', {})).toBe(120_000)
  })

  it('gives a plugin install or update the three minutes its dashboard route had', () => {
    expect(rpcTimeoutMs('plugins.manage', { action: 'install', catalog_name: 'x' })).toBe(180_000)
    expect(rpcTimeoutMs('plugins.manage', { action: 'update', name: 'x' })).toBe(180_000)
    expect(rpcTimeoutMs('plugins.manage', { action: 'list' })).toBe(120_000)
  })
})

describe('the note a compression leaves', () => {
  it('is Hermes’ summary lines', () => {
    expect(compressionNote({ status: 'compressed', summary: { headline: 'Compressed: 450 → 40 messages', token_line: 'Approx request size: ~549,355 → ~60,000 tokens' } }))
      .toBe('Compressed: 450 → 40 messages\n\nApprox request size: ~549,355 → ~60,000 tokens')
  })

  it('keeps a refusal’s words, as Hermes reports it', () => {
    const note = compressionNote({ status: 'noop', summary: { headline: 'Compression refused (summary would grow the conversation): 450 messages preserved', note: 'No messages were removed.' } })
    expect(note).toContain('Compression refused')
    expect(note).toContain('No messages were removed.')
  })

  it('marks an abort', () => {
    expect(compressionNote({ status: 'aborted', summary: { headline: 'Compression aborted: 450 messages preserved' } })).toBe('⚠️ Compression aborted: 450 messages preserved')
  })

  it('shows a preview’s lines', () => {
    expect(compressionNote({ status: 'preview', lines: ['Would summarize 400 messages', 'Keeps 50'] })).toBe('Would summarize 400 messages\nKeeps 50')
  })

  it('falls back to the host’s words, then the count', () => {
    expect(compressionNote({ host_ack: { output: 'Done.' } })).toBe('Done.')
    expect(compressionNote({ removed: 12 })).toBe('Compressed 12 messages.')
    expect(compressionNote({})).toBe('Nothing to compress.')
    expect(compressionNote({ lock_held: true })).toBe('Compression is already in progress.')
  })
})

describe('a chat compressing', () => {
  afterEach(() => vi.useRealTimers())

  it('shows while its call runs, and through two at once until both end', () => {
    expect(isCompressing('a')).toBe(false)
    const first = beginCompressing('a')
    const second = beginCompressing('a')
    expect(isCompressing('a')).toBe(true)
    expect(isCompressing('b')).toBe(false)
    first()
    first()
    expect(isCompressing('a')).toBe(true)
    second()
    expect(isCompressing('a')).toBe(false)
  })

  it("stays while Hermes goes on, until it's done or one budget passes", () => {
    vi.useFakeTimers()
    hermesCompressing('c', 's9', 1000)
    expect(isCompressing('c')).toBe(true)
    hermesCompressed('c')
    expect(isCompressing('c')).toBe(false)
    hermesCompressing('c', 's9', 1000)
    vi.advanceTimersByTime(1001)
    expect(isCompressing('c')).toBe(false)
    // Its end heard while another chat is on screen, by the live session it ran on.
    hermesCompressing('d', 's10', 1000)
    hermesCompressedSession('s11')
    expect(isCompressing('d')).toBe(true)
    hermesCompressedSession('s10')
    expect(isCompressing('d')).toBe(false)
  })

  it("reads Hermes' compaction edges, not its one-shot warnings", () => {
    expect(compactionEdge({ kind: 'compacting', text: '🗜️ Compressing context…' })).toBe('compacting')
    expect(compactionEdge({ kind: 'compacted', text: 'done' })).toBe('compacted')
    expect(compactionEdge({ kind: 'compacting', text: '⚠️ Session compressed 3 times' })).toBeNull()
    expect(compactionEdge({ kind: 'compacting', text: 'ℹ Raised the threshold' })).toBeNull()
    expect(compactionEdge({ kind: 'compressing' })).toBeNull()
    expect(compactionEdge(null)).toBeNull()
  })

  it("tells Hermes' refusal of a second compression from a busy turn", () => {
    expect(compressionAlreadyRunning(new GatewayError('session busy — a /compress is running; run /compress when it finishes.', 4009))).toBe(true)
    expect(compressionAlreadyRunning(new Error('Compression is already in progress.'))).toBe(true)
    expect(compressionAlreadyRunning(new GatewayError('session busy — /interrupt the current turn before /compress', 4009))).toBe(false)
    expect(compressionAlreadyRunning(new GatewayError('session busy', 4009))).toBe(false)
    expect(compressionAlreadyRunning(new GatewayError('session busy — a turn is running; stop it before compressing', 4009))).toBe(false)
  })
})
