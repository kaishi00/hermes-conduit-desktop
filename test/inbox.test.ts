import { describe, expect, it } from 'vitest'
import {
  applyInboxError,
  applyInboxList,
  applyInboxUnsupported,
  beginOptimisticInboxRead,
  confirmOptimisticInboxRead,
  decodeInboxList,
  enterInboxScope,
  inboxScopeKey,
  initialInboxState,
  isMissingInboxRpc,
  isRunningInboxSession,
  rollbackOptimisticInboxRead
} from '../src/renderer/src/state/inbox'

describe('Hermes scheduled-job Inbox state', () => {
  it('decodes inbox.list payloads and falls back when job_name is blank', () => {
    const decoded = decodeInboxList({
      items: [
        {
          session_id: 'local-run-1',
          job_id: 'job-1',
          job_name: 'Release Brief',
          delivered_at: 1765000000.5,
          preview: '  All checks green.  ',
          unread: true,
          running: false
        },
        {
          session_id: 'local-run-2',
          job_id: 'job-2',
          job_name: '',
          delivered_at: 1765000100,
          preview: '',
          unread: false,
          running: true
        }
      ],
      unread_count: 1
    })

    expect(decoded.unreadCount).toBe(1)
    expect(decoded.items).toHaveLength(2)
    expect(decoded.items[0]).toEqual({
      sessionId: 'local-run-1',
      jobId: 'job-1',
      jobName: 'Release Brief',
      deliveredAt: 1765000000.5,
      preview: 'All checks green.',
      unread: true,
      running: false
    })
    expect(decoded.items[1]?.jobName).toBe('job-2')
    expect(decoded.items[1]?.running).toBe(true)
  })

  it('preserves optimistic read toggles across stale list responses and rolls back on failure', () => {
    const scope = inboxScopeKey('https://hermes.local', 'default')
    let state = enterInboxScope(initialInboxState(), scope, true)
    const list = {
      items: [
        { sessionId: 's1', jobId: 'j1', jobName: 'Brief', deliveredAt: 100, preview: 'Hi', unread: true, running: false },
        { sessionId: 's2', jobId: 'j2', jobName: 'Build', deliveredAt: 200, preview: 'Running', unread: true, running: true }
      ],
      unreadCount: 2
    }

    state = applyInboxList(state, list, scope)
    expect(state.available).toBe(true)
    expect(state.loaded).toBe(true)
    expect(state.unreadCount).toBe(2)
    expect(isRunningInboxSession(state, 's2')).toBe(true)
    expect(isRunningInboxSession(state, 's1')).toBe(false)

    const opt = beginOptimisticInboxRead(state, 's1', true, scope)
    expect(opt.changed).toBe(true)
    state = opt.state
    expect(state.unreadCount).toBe(1)
    expect(state.items[0]?.unread).toBe(false)

    // Stale inbox.list must not overwrite unconfirmed optimistic read.
    state = applyInboxList(state, list, scope)
    expect(state.unreadCount).toBe(1)
    expect(state.items[0]?.unread).toBe(false)

    // Failure rolls back cleanly.
    state = rollbackOptimisticInboxRead(state, 's1', true, scope)
    expect(state.unreadCount).toBe(2)
    expect(state.items[0]?.unread).toBe(true)

    // Confirm clears pending write.
    state = beginOptimisticInboxRead(state, 's1', true, scope).state
    state = confirmOptimisticInboxRead(state, 's1', false, scope)
    expect(state.pendingWrites).toEqual({})
  })

  it('isolates scopes, keeps items on transient errors, and hides on -32601', () => {
    const scopeA = inboxScopeKey('https://a.local', 'default')
    const scopeA2 = inboxScopeKey('https://a.local', 'ops')
    const scopeB = inboxScopeKey('https://b.local', 'default')

    let state = enterInboxScope(initialInboxState(), scopeA, true)
    const list = {
      items: [{ sessionId: 's1', jobId: 'j1', jobName: 'Brief', deliveredAt: 100, preview: 'Hi', unread: true, running: false }],
      unreadCount: 1
    }
    state = applyInboxList(state, list, scopeA)
    expect(state.available).toBe(true)

    // Profile switch keeps availability on the same host, clears items.
    state = enterInboxScope(state, scopeA2, false)
    expect(state.available).toBe(true)
    expect(state.items).toHaveLength(0)

    // Late response from old scope is ignored.
    state = applyInboxList(state, list, scopeA)
    expect(state.items).toHaveLength(0)

    // Host switch resets availability.
    state = enterInboxScope(state, scopeB, true)
    expect(state.available).toBe(false)

    state = applyInboxError(state, 'Could not load Inbox.', scopeB)
    expect(state.loadError).toBe('Could not load Inbox.')

    state = applyInboxList(state, list, scopeB)
    expect(state.loadError).toBeNull()
    state = applyInboxError(state, 'Transient', scopeB)
    expect(state.loadError).toBeNull()
    expect(state.items).toHaveLength(1)

    state = applyInboxUnsupported(state, scopeB)
    expect(state.available).toBe(false)
    expect(state.items).toHaveLength(0)
    expect(state.unreadCount).toBe(0)

    expect(isMissingInboxRpc({ code: -32601, message: 'Method not found' })).toBe(true)
    expect(isMissingInboxRpc(new Error('unknown method: inbox.list'))).toBe(true)
    expect(isMissingInboxRpc(new Error('timeout'))).toBe(false)
  })
})
