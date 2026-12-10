import { describe, expect, it } from 'vitest'
import { GatewayError } from '../src/renderer/src/gateway'
import { asksForResume, isRuntimeGone } from '../src/renderer/src/state/runtimeGone'

describe('isRuntimeGone', () => {
  it("reads Hermes' cleared runtime as gone", () => {
    expect(isRuntimeGone(new GatewayError('session not found', 4001))).toBe(true)
    expect(isRuntimeGone(new GatewayError('not found', 4001, 'not_found'))).toBe(true)
    expect(isRuntimeGone(new Error('Session not found'))).toBe(true)
  })

  it("keeps the authority's other refusals and other errors as they are", () => {
    expect(isRuntimeGone(new GatewayError('no', 4001, 'permission_denied'))).toBe(false)
    expect(isRuntimeGone(new GatewayError('session busy', 4009))).toBe(false)
    expect(isRuntimeGone(new GatewayError('owned', 4090, 'SESSION_NOT_OWNED'))).toBe(false)
    expect(isRuntimeGone(null)).toBe(false)
  })
})

describe('asksForResume', () => {
  it("reads the authority's refusal of a connection that never opened the chat", () => {
    expect(asksForResume(new GatewayError('permission_denied', 4001, 'permission_denied', 'resume required'))).toBe(true)
    expect(asksForResume(new Error('permission_denied'))).toBe(true)
  })

  it('leaves every other refusal alone', () => {
    expect(asksForResume(new GatewayError('session not found', 4001))).toBe(false)
    expect(asksForResume(new GatewayError('owned', 4090, 'SESSION_NOT_OWNED'))).toBe(false)
    expect(asksForResume(new Error('permission denied by the proxy'))).toBe(false)
    expect(asksForResume(null)).toBe(false)
  })
})
