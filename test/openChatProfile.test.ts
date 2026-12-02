import { describe, expect, it } from 'vitest'
import { profileFollowingOpenChat } from '../src/renderer/src/state/openChatProfile'

// Desktop issue 1023 (RuanMD): the strip lit Atlas while a Subido chat was open.
describe('the profile strip follows the open chat', () => {
  it('moves to the open chat’s profile, and leaves All and a matching pick alone', () => {
    expect(profileFollowingOpenChat('atlas', { id: 'c1', profile: 'subido' })).toBe('subido')
    expect(profileFollowingOpenChat('atlas', { id: 'c1' })).toBe('default')
    expect(profileFollowingOpenChat('Atlas', { id: 'c1', profile: 'atlas' })).toBeNull()
    expect(profileFollowingOpenChat(null, { id: 'c1', profile: 'subido' })).toBeNull()
    // A new chat for another bot follows too; an empty new chat with no profile doesn't.
    expect(profileFollowingOpenChat('atlas', { id: null, profile: 'kira' })).toBe('kira')
    expect(profileFollowingOpenChat('atlas', { id: null })).toBeNull()
  })
})
