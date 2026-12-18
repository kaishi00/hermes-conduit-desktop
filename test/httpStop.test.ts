// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import { gateway } from '../src/renderer/src/gateway'

// desktop#1230: a caller that stops waiting (a reconnected call and its 8 s wait for the gap's words) ends the
// request in main too, named by a ticket, instead of leaving it to its own three-to-ten-minute timeout.

interface Asked {
  method: string
  path: string
  ticket?: string
  host?: string
}
let asked: Asked[] = []
let stopped: string[] = []
let answer: ((result: unknown) => void) | null = null

beforeEach(() => {
  asked = []
  stopped = []
  answer = null
  ;(window as unknown as { conduit: unknown }).conduit = {
    httpOutcome: (method: string, path: string, _body?: unknown, _timeoutMs?: number, host?: string, ticket?: string) => {
      asked.push({ method, path, ticket, host })
      return new Promise(resolve => {
        answer = result => resolve({ ok: true, result })
      })
    },
    httpCancel: (ticket: string) => void stopped.push(ticket)
  }
})

describe('an http call the window can stop', () => {
  it('names it with a ticket and ends it in main when the caller stops waiting', async () => {
    const stop = new AbortController()
    const call = gateway.http('POST', '/api/audio/transcribe', { mime_type: 'audio/webm' }, 180_000, stop.signal)
    await Promise.resolve()
    expect(asked).toHaveLength(1)
    const ticket = asked[0]!.ticket ?? ''
    expect(ticket).not.toBe('')
    // Only the host shown gets it, as before.
    expect(asked[0]!.host).toBeUndefined()
    stop.abort()
    expect(stopped).toEqual([ticket])
    answer?.('take the next exit')
    expect(await call).toBe('take the next exit')
  })

  it('keeps a fallback upload pinned to the captured dashboard and still cancels by request ticket', async () => {
    const stop = new AbortController()
    const original = 'https://before.example.test'
    const call = gateway.http('POST', '/api/audio/transcribe', {}, 180_000, stop.signal, original)
    expect(asked[0]).toMatchObject({ path: '/api/audio/transcribe', host: original })
    stop.abort()
    expect(stopped).toEqual([asked[0]!.ticket])
    answer?.('')
    await call
  })

  it('sends no ticket for a caller that cannot stop it', async () => {
    const call = gateway.http('GET', '/api/whatever')
    await Promise.resolve()
    expect(asked).toHaveLength(1)
    expect(asked[0]!.ticket).toBeUndefined()
    answer?.({ ok: true })
    await call
  })

  it('refuses a call whose caller stopped before it was sent', async () => {
    const stop = new AbortController()
    stop.abort()
    await expect(gateway.http('POST', '/api/whatever', {}, 1_000, stop.signal)).rejects.toThrow('Aborted')
    expect(asked).toEqual([])
  })
})
