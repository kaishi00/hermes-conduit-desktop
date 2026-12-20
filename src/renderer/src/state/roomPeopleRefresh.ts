/**
 * A change another surface made that decides who's who in an open room over
 * Links (a mark in Settings > Multiplayer's Your other Hermes, issue 4795):
 * every room screen reading `/rooms/people` reads it again, as the phone's
 * `refreshActiveRoomPeople` does. A room opened later reads it fresh anyway.
 */
const listeners = new Set<() => void>()

/** Ask open room screens to read the room's people again. */
export function refreshOpenRoomPeople(): void {
  for (const listener of [...listeners]) listener()
}

/** Hear those asks while a room screen reads its room's people; returns the unsubscribe. */
export function onOpenRoomPeopleRefresh(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
