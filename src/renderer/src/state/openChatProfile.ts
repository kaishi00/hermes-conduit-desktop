/**
 * The profile strip follows the open chat (desktop issue 1023). With a
 * profile picked on the strip, a chat of another profile opened some other
 * way (a pin, search, a notification, Back) left the strip lit on the first
 * one, so the chat looked like it would go to that bot. The strip now moves
 * to the open chat's profile, as the phone's profile follows the chat it
 * opens. With All picked, the list shows every profile's chats, so it stays.
 *
 * The profile the strip should show, or null to leave it.
 */
export function profileFollowingOpenChat(listProfile: string | null, open: { id: string | null; profile?: string }): string | null {
  if (!listProfile) return null
  if (open.id === null && open.profile === undefined) return null
  const owner = open.profile ?? 'default'
  return owner.toLowerCase() === listProfile.toLowerCase() ? null : owner
}
