import { describe, expect, it } from 'vitest'
import { DraftStore, chatDraft, claimedDraftKey, draftStoreKey, isEmptyDraft, joinDrafts } from '../src/renderer/src/state/composerDrafts'
import { genuiDraftReceiver } from '../src/renderer/src/state/genuiDraftReceiver'
import type { WorkspaceReference } from '../src/renderer/src/state/workspaceReferences'

const words = (text: string) => ({ text, attachments: [], replyTo: null })

describe('composer drafts', () => {
  it('keeps the newer copy of a workspace reference when a refused send returns the same one', () => {
    const newer: WorkspaceReference = { id: 'report', name: 'report.txt', path: '/work/report.txt', kind: 'file' }
    const another: WorkspaceReference = { id: 'photos', name: 'photos', path: '/work/photos', kind: 'folder' }
    const draft = joinDrafts(
      { ...words(''), references: [newer] },
      { ...words(''), references: [{ ...newer, name: 'older name' }, another] }
    )
    expect(draft.references).toEqual([newer, another])
  })

  it('keeps a draft for its own chat until an empty one replaces it', () => {
    const store = new DraftStore()
    const a = draftStoreKey('https://one', chatDraft('default', 's1'))
    const b = draftStoreKey('https://one', chatDraft('default', 's2'))
    store.save(a, words('half a thought'))
    expect(store.peek(a)?.text).toBe('half a thought')
    expect(store.peek(b)).toBeNull()
    store.save(a, words(''))
    expect(store.peek(a)).toBeNull()
  })

  it('tells hosts, profiles and new chats apart', () => {
    const one = draftStoreKey('https://one', chatDraft('default', null))
    expect(one).not.toBe(draftStoreKey('https://two', chatDraft('default', null)))
    expect(one).not.toBe(draftStoreKey('https://one', chatDraft('work', null)))
    expect(chatDraft('default', undefined)).toBe(chatDraft('default', null))
  })

  it('holds the 12 most recently left drafts, like the phone', () => {
    const store = new DraftStore()
    for (let i = 0; i < 14; i++) store.save(`k${i}`, words(`draft ${i}`))
    expect(store.size).toBe(12)
    expect(store.peek('k0')).toBeNull()
    expect(store.peek('k1')).toBeNull()
    expect(store.peek('k13')?.text).toBe('draft 13')
    // Leaving a chat again makes its draft the newest.
    store.save('k2', words('draft 2 again'))
    store.save('k14', words('draft 14'))
    expect(store.peek('k2')?.text).toBe('draft 2 again')
    expect(store.peek('k3')).toBeNull()
  })

  it("drops a signed-out host's drafts and keeps the others", () => {
    const store = new DraftStore()
    store.save(draftStoreKey('https://one', 'room'), words('one'))
    store.save(draftStoreKey('https://one:8443', 'room'), words('other port'))
    store.save(draftStoreKey('https://two', 'room'), words('two'))
    store.dropHost('https://one')
    expect(store.peek(draftStoreKey('https://one', 'room'))).toBeNull()
    expect(store.peek(draftStoreKey('https://one:8443', 'room'))?.text).toBe('other port')
    expect(store.peek(draftStoreKey('https://two', 'room'))?.text).toBe('two')
  })

  it('counts a quoted reply or a file as a draft', () => {
    expect(isEmptyDraft(words(''))).toBe(true)
    expect(isEmptyDraft({ text: '', attachments: [], replyTo: { text: 'quoted' } as never })).toBe(false)
  })
})

describe("a New Chat's draft, once the chat has its id (desktop#1130)", () => {
  it('moves to the chat and leaves the New Chat key blank for the tab to reuse', () => {
    const store = new DraftStore()
    const fresh = draftStoreKey('https://one', chatDraft('default', 'new\u0000tab1'))
    const chat = draftStoreKey('https://one', chatDraft('default', 's1'))
    store.save(fresh, words('typed after the send'))
    expect(store.carry(fresh, chat)?.text).toBe('typed after the send')
    expect(store.peek(fresh)).toBeNull()
    expect(store.peek(chat)?.text).toBe('typed after the send')
  })

  it('keeps the words newer than a draft already kept for the chat', () => {
    const store = new DraftStore()
    store.save('fresh', words('newer'))
    store.save('chat', words('older'))
    store.carry('fresh', 'chat')
    expect(store.peek('chat')?.text).toBe('newer\n\nolder')
    expect(store.peek('fresh')).toBeNull()
  })

  it('carries files and a reply along with the words', () => {
    const store = new DraftStore()
    const file = { id: 'f1' } as never
    const reply = { id: 'r1', text: 'quoted' } as never
    store.save('fresh', { text: '', attachments: [file], replyTo: reply })
    store.carry('fresh', 'chat')
    const kept = store.peek('chat')!
    expect(kept.attachments.map(a => (a as { id: string }).id)).toEqual(['f1'])
    expect((kept.replyTo as { id: string } | null)?.id).toBe('r1')
  })

  it('leaves what the chat already keeps alone when nothing waits in the New Chat key', () => {
    const store = new DraftStore()
    store.save('chat', words('kept for the chat'))
    expect(store.carry('fresh', 'chat')?.text).toBe('kept for the chat')
    expect(store.peek('fresh')).toBeNull()
  })
})

describe('the draft a New Chat’s send made (desktop#1130)', () => {
  it('names the chat’s key only while that chat is the one open', () => {
    const claim = { id: 's1' }
    expect(claimedDraftKey(claim, { id: 's1', profile: 'work' })).toBe(chatDraft('work', 's1'))
    expect(claimedDraftKey(claim, { id: 's2', profile: 'work' })).toBeNull()
    expect(claimedDraftKey(claim, { id: null, profile: 'work' })).toBeNull()
  })

  it('keys by the profile the open chat has now, not the one the send started in', () => {
    // The roster lands while the send is out and names the bot: the composer keys by that profile, and so does the claim.
    expect(claimedDraftKey({ id: 's1' }, { id: 's1', profile: 'beacon' })).toBe(chatDraft('beacon', 's1'))
  })

  it('claims nothing without a send', () => {
    expect(claimedDraftKey(null, { id: 's1' })).toBeNull()
  })
})


describe('GenUI draft admission', () => {
  it('refuses an absent composer without creating a hidden draft', () => {
    const store = new DraftStore()
    expect(store.insertGenuiDraft('absent', 'board words')).toBe(false)
    expect(store.peek('absent')).toBeNull()
  })
  it('routes to the exact host, profile and chat only', () => {
    const store = new DraftStore(), called: string[] = []
    const a = draftStoreKey('https://a', chatDraft('beta', 'same'))
    const b = draftStoreKey('https://a', chatDraft('default', 'same'))
    store.show(a, { putBack: () => {}, typeIn: () => {}, insertGenuiDraft: words => { called.push(words); return true } })
    expect(store.insertGenuiDraft(b, 'wrong')).toBe(false)
    expect(store.insertGenuiDraft(a, 'right')).toBe(true)
    expect(called).toEqual(['right'])
  })
  it('refuses after the composer unmounts', () => {
    const store = new DraftStore()
    const remove = store.show('one', { putBack: () => {}, typeIn: () => {}, insertGenuiDraft: () => true })
    remove()
    expect(store.insertGenuiDraft('one', 'late')).toBe(false)
  })
  it('requires an explicit affirmative insertion receipt', () => {
    const store = new DraftStore()
    store.show('one', { putBack: () => {}, typeIn: () => {}, insertGenuiDraft: () => false })
    expect(store.insertGenuiDraft('one', 'refused')).toBe(false)
    store.show('one', { putBack: () => {}, typeIn: () => {} })
    expect(store.insertGenuiDraft('one', 'not supported')).toBe(false)
  })
  it('rejects empty and oversized words before reaching the composer', () => {
    const store = new DraftStore(); let count = 0
    store.show('one', { putBack: () => {}, typeIn: () => {}, insertGenuiDraft: () => { count++; return true } })
    expect(store.insertGenuiDraft('one', '   ')).toBe(false)
    expect(store.insertGenuiDraft('one', 'x'.repeat(256 * 1024 + 1))).toBe(false)
    expect(count).toBe(0)
  })
})


describe('GenUI focus-lifetime draft receiver', () => {
  const focus = { host: 'https://one', profile: 'beta', conversation: 'same' }
  const request = { id: 'id', epoch: 'epoch', focus, text: 'board text' }
  it('acknowledges only one insertion, refusing replay and wrong epoch/profile', () => {
    const store = new DraftStore(), inserted: string[] = [], receipts: unknown[] = []
    store.show(draftStoreKey(focus.host, chatDraft(focus.profile, focus.conversation)), { putBack: () => {}, typeIn: () => {}, insertGenuiDraft: words => { inserted.push(words); return true } })
    const receive = genuiDraftReceiver(focus, 'epoch', store, (id, ok) => receipts.push([id, ok]))
    receive({ ...request, epoch: 'stale' }); receive({ ...request, focus: { ...focus, profile: 'default' } }); receive(request); receive(request)
    expect(inserted).toEqual(['board text']); expect(receipts).toEqual([['id', true]])
  })
  it('does not acknowledge an exception as a definite refusal', () => {
    const store = new DraftStore(), receipts: unknown[] = []
    store.show(draftStoreKey(focus.host, chatDraft(focus.profile, focus.conversation)), { putBack: () => {}, typeIn: () => {}, insertGenuiDraft: () => { throw new Error('uncertain') } })
    const receive = genuiDraftReceiver(focus, 'epoch', store, (id, ok) => receipts.push([id, ok]))
    receive(request); receive(request)
    expect(receipts).toEqual([])
  })
})
