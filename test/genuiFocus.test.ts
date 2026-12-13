import { describe, expect, it } from 'vitest'
import { focusedGenuiOwner } from '../src/shared/genuiFocus'
const input = { visible: true, host: 'https://fixture.invalid', selectedId: 'chat1', selectedProfile: 'beta', openedId: 'chat1', openedProfile: 'beta' }
describe('visible GenUI transcript focus', () => {
  it('binds only the resolved matching conversation and named profile', () => expect(focusedGenuiOwner(input)).toEqual({ host: input.host, profile: 'beta', conversation: 'chat1' }))
  it('allows an explicitly named default profile', () => expect(focusedGenuiOwner({ ...input, selectedProfile: 'default', openedProfile: 'default' })?.profile).toBe('default'))
  it.each([{ visible: false }, { host: undefined }, { selectedId: null }, { openedId: null }, { openedId: 'chat2' }, { openedProfile: 'default' }, { selectedProfile: undefined, openedProfile: undefined }, { selectedProfile: 'current', openedProfile: 'current' }])('refuses stale, hidden or unresolved focus %#', change => expect(focusedGenuiOwner({ ...input, ...change })).toBeNull())
})
