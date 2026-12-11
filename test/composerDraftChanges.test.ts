import { describe, expect, it } from 'vitest'
import { cleanChanges } from '../src/shared/composerDrafts'

const draft = { text: 'half a thought', attachments: [], replyTo: null }

describe('a window’s draft changes at the IPC boundary (desktop#1588)', () => {
  it('refuses a change with no key to keep it under, as it refuses an empty host', () => {
    expect(cleanChanges([{ kind: 'set', key: '', draft }])).toEqual([])
    expect(cleanChanges([{ kind: 'drop', key: '' }])).toEqual([])
    expect(cleanChanges([{ kind: 'dropHost', host: '' }])).toEqual([])
    expect(cleanChanges([{ kind: 'moveHost', from: '', to: 'https://new' }])).toEqual([])
    // A move to no address names no host either: the drafts would land where no later dropHost reaches them.
    expect(cleanChanges([{ kind: 'moveHost', from: 'https://one', to: '' }])).toEqual([])
  })

  it('keeps the changes that name a real key or host', () => {
    expect(cleanChanges([{ kind: 'set', key: 'k', draft }])).toEqual([{ kind: 'set', key: 'k', draft }])
    expect(cleanChanges([{ kind: 'drop', key: 'k' }])).toEqual([{ kind: 'drop', key: 'k' }])
    expect(cleanChanges([{ kind: 'dropHost', host: 'https://one' }])).toEqual([{ kind: 'dropHost', host: 'https://one' }])
    expect(cleanChanges([{ kind: 'moveHost', from: 'https://one', to: 'https://new' }])).toEqual([{ kind: 'moveHost', from: 'https://one', to: 'https://new' }])
  })
})
