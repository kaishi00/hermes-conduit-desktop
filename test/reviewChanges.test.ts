import { describe, expect, it } from 'vitest'
import { changeFolder, changePlace, groupChanges, matchReview, parseReviewChanges, reviewChangesPath, type KeptReview } from '../src/renderer/src/state/reviewChanges'

const review = (at: number, summary: string): KeptReview => ({ id: String(at), at, summary, changes: [{ area: 'memory', action: 'added', text: String(at) }] })

describe('what a self-improvement review changed (desktop issue 1757)', () => {
  it('asks for every id the chat goes by, on its profile', () => {
    expect(reviewChangesPath(['a', 'b', 'a'], 'work')).toBe('/api/plugins/conduit_push/review-changes?session_id=a&session_id=b&profile=work')
    expect(reviewChangesPath([], 'default')).toBe('/api/plugins/conduit_push/review-changes')
    expect(reviewChangesPath(['a b'], 'default')).toBe('/api/plugins/conduit_push/review-changes?session_id=a%20b')
  })

  it('reads only the changes it knows', () => {
    expect(
      parseReviewChanges({
        reviews: [
          { id: 'r', at: 5, summary: 'Memory updated', changes: [{ area: 'memory', action: 'added', text: 'x', path: '/h/memories/MEMORY.md' }, { area: 'odd', action: 'added' }, { area: 'skill', action: 'changed' }] },
          { id: 'empty', at: 6, changes: [] },
          { at: 'late', changes: [{ area: 'user', action: 'removed' }] }
        ]
      })
    ).toEqual([{ id: 'r', at: 5, summary: 'Memory updated', changes: [{ area: 'memory', action: 'added', text: 'x', path: '/h/memories/MEMORY.md' }] }])
    expect(parseReviewChanges(null)).toEqual([])
  })

  it('finds the review a card shows by its words, nearest its time', () => {
    const kept = [review(300, 'Memory updated'), review(200, "Skill 'x' patched"), review(100, 'Memory updated')]
    expect(matchReview(kept, 'Memory updated', 110_000)?.id).toBe('100')
    expect(matchReview(kept, 'Memory updated', undefined)?.id).toBe('300')
    expect(matchReview([...kept].reverse(), 'Memory updated', undefined)?.id).toBe('300')
    // Hermes' words in another language around the summary still find it.
    expect(matchReview(kept, "Revisão: Skill 'x'   patched", 250_000)?.id).toBe('200')
    // No words to go by: the nearest within two minutes, else none.
    expect(matchReview(kept, 'Memória atualizada', 290_000)?.id).toBe('300')
    expect(matchReview(kept, 'Memória atualizada', 900_000)).toBeNull()
    expect(matchReview(kept, 'Memória atualizada', undefined)).toBeNull()
    // A card whose own review has gone takes no other with the same words.
    expect(matchReview(kept, 'Memory updated', 300_000 + 86_400_000)).toBeNull()
  })

  it('groups by what happened and names where each landed', () => {
    const groups = groupChanges([
      { area: 'skill', action: 'removed', name: 'old' },
      { area: 'memory', action: 'added' },
      { area: 'user', action: 'changed' }
    ])
    expect(groups.map(g => g.action)).toEqual(['added', 'changed', 'removed'])
    expect(changePlace({ area: 'user', action: 'changed' })).toBe('User profile')
    expect(changePlace({ area: 'skill', action: 'changed', name: 'deploy', file: 'references/ci.md' })).toBe('Skill deploy · references/ci.md')
  })

  it('opens a skill in its own folder, anything else in the file’s', () => {
    expect(changeFolder({ area: 'skill', action: 'changed', name: 'd', path: '/s/d/references/ci.md', folder: '/s/d' })).toBe('/s/d')
    expect(changeFolder({ area: 'memory', action: 'added', path: 'C:\\h\\memories\\MEMORY.md' })).toBe('C:\\h\\memories')
    expect(changeFolder({ area: 'skill', action: 'removed', name: 'gone' })).toBeNull()
  })
})
