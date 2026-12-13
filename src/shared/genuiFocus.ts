import type { GenuiFocus } from './ipc'

/** Hermes treats `current` as an alias for the request's effective home, not
 * a stable named profile. Never infer a name from an absent selection. */
export const validGenuiProfile = (x: unknown): x is string => typeof x === 'string' && x !== 'current' && x.length <= 64 && /^[a-z0-9][a-z0-9_-]*$/.test(x) && !/[^a-z0-9_-]/.test(x)

export function focusedGenuiOwner(input: { visible: boolean; host?: string; selectedId: string | null; selectedProfile?: string; openedId: string | null; openedProfile?: string }): GenuiFocus | null {
  const { visible, host, selectedId, selectedProfile, openedId, openedProfile } = input
  if (!visible || !host || !selectedId || selectedId !== openedId || !validGenuiProfile(selectedProfile) || openedProfile !== selectedProfile) return null
  return { host, profile: selectedProfile, conversation: selectedId }
}
