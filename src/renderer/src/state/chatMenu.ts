import { t } from '@shared/i18n'
import type { HeaderMenuItem } from '../components/HeaderMenu'
import type { MoveTarget } from '../components/ChatList'
import type { ChatRow } from './chats'
import type { ProjectChat } from './projects'
import { MUTE_CHOICES, muteEnd, type ChatMute } from './chatMute'

/** What the open chat's menu can do: each step left out is one this chat or this Hermes doesn't offer. */
export interface ChatMenuSteps {
  /** The chat list row's opening lines (desktop issue 1172): left out in the open chat's own header menu. */
  openBeside?: () => void
  openInTab?: () => void
  /** Open in New Window, or Show Window when the chat has one. */
  openInWindow?: { shown: boolean; open: () => void }
  archive?: () => void
  pin?: () => void
  /** Whether it's starred, with its switch. */
  star?: { on: boolean; toggle: () => void }
  done?: { on: boolean; toggle: () => void }
  /** Its mute (null when it has none), and the change: seconds, null until unmuted, 0 to unmute. */
  mute?: { now: ChatMute | null; set: (seconds: number | null) => void }
  /** Category (issue 3658): the names, the one it's filed under, and the ways to file it. */
  category?: { names: string[]; current: string | null; file: (name: string | null) => void; create: () => void }
  /** Mark as read or unread, with its switch. */
  read?: { unread: boolean; toggle: () => void }
  rename?: () => void
  move?: { targets: () => Promise<MoveTarget[]>; to: (target: MoveTarget) => void }
  /** Export Chat… (desktop issue 1069): Hermes' export of the chat, saved where the person picks. */
  exportChat?: () => void
  remove?: () => void
}

/**
 * The open chat's menu in its header (issue 448): its row's steps in the
 * chat list, in the list's order. Open Beside and Open in New Window are the
 * header's own buttons, the open chat is read, and a pinned chat's place
 * among the pins is the list's to change, so those stay out unless a caller
 * passes them (a chat in the Projects view, issue 1172, has the row's full menu).
 */
export function chatMenuItems(row: Pick<ChatRow, 'pinned'>, steps: ChatMenuSteps): HeaderMenuItem[] {
  const items: HeaderMenuItem[] = []
  if (steps.openBeside) items.push({ key: 'beside', label: t('Open Beside'), onClick: steps.openBeside })
  if (steps.openInTab) items.push({ key: 'tab', label: t('Open in New Tab'), onClick: steps.openInTab })
  if (steps.openInWindow) items.push({ key: 'window', label: steps.openInWindow.shown ? t('Show Window') : t('Open in New Window'), onClick: steps.openInWindow.open })
  if (steps.archive) items.push({ key: 'archive', label: t('Archive'), onClick: steps.archive })
  if (steps.pin) items.push({ key: 'pin', label: row.pinned ? t('Unpin') : t('Pin'), onClick: steps.pin })
  if (steps.star) items.push({ key: 'star', label: steps.star.on ? t('Unstar') : t('Star'), onClick: steps.star.toggle })
  if (steps.done) items.push({ key: 'done', label: steps.done.on ? t('Mark as Not Done') : t('Mark as Done'), onClick: steps.done.toggle })
  if (steps.mute) {
    const { now, set } = steps.mute
    items.push(
      now
        ? {
            key: 'unmute',
            label: now.until === null ? t('Unmute Notifications') : t('Unmute (Muted Until {time})', { time: muteEnd(now.until) }),
            onClick: () => set(0)
          }
        : {
            key: 'mute',
            label: t('Mute Notifications'),
            items: () => MUTE_CHOICES.map(choice => ({ key: choice.key, label: choice.label(), onClick: () => set(choice.seconds) }))
          }
    )
  }
  if (steps.category) {
    const { names, current, file, create } = steps.category
    items.push({
      key: 'category',
      label: t('Category'),
      items: () => [
        ...names.map(name => ({ key: `category:${name}`, label: `${current && current.toLowerCase() === name.toLowerCase() ? '✓ ' : ''}${name}`, onClick: () => file(name) })),
        { key: 'category-new', label: t('New Category…'), onClick: create },
        ...(current ? [{ key: 'category-none', label: t('Remove from Category'), onClick: () => file(null) }] : [])
      ]
    })
  }
  if (steps.read) items.push({ key: 'read', label: steps.read.unread ? t('Mark as read') : t('Mark as unread'), onClick: steps.read.toggle })
  if (steps.rename) items.push({ key: 'rename', label: t('Rename'), onClick: steps.rename })
  if (steps.move) {
    const { targets, to } = steps.move
    items.push({
      key: 'move',
      label: t('Move to Project'),
      loading: t('Loading projects…'),
      empty: t('No Projects'),
      items: async () => (await targets()).map(target => ({ key: target.id, label: target.title, title: target.path, onClick: () => to(target) }))
    })
  }
  if (steps.exportChat) items.push({ key: 'export', label: t('Export Chat…'), onClick: steps.exportChat })
  if (steps.remove) items.push({ key: 'delete', label: t('Delete'), danger: true, onClick: steps.remove })
  return items
}

/**
 * A chat in a Projects page as a row (issue 1172): the chat list's row when it holds the chat, else one made from what
 * the project lists. The profile is the chat's, else the list's, as opening it takes. A made row has no say on Pin or
 * Archive unless the project's data carries the flag, so those lines are `skip`ped rather than shown wrong.
 */
export function projectChatRow(
  item: ProjectChat,
  rows: readonly ChatRow[] | null | undefined,
  listProfile: string | null | undefined,
  /** Tried when `rows` lacks the chat: the raw list, where `rows` is the list as drawn (voice rows are only there). */
  fallbackRows?: readonly ChatRow[] | null
): { row: ChatRow; skip: Array<keyof ChatMenuSteps> } {
  const profile = item.profile ?? listProfile ?? undefined
  const same = (a?: string) => (a ?? 'default').toLowerCase() === (profile ?? 'default').toLowerCase()
  const listed = rows?.find(row => row.id === item.id && same(row.profile)) ?? fallbackRows?.find(row => row.id === item.id && same(row.profile))
  if (listed) return { row: listed, skip: [] }
  const skip: Array<keyof ChatMenuSteps> = []
  if (item.pinned === undefined) skip.push('pin')
  if (item.archived !== false) skip.push('archive')
  return {
    row: {
      id: item.id,
      title: item.title,
      preview: item.preview,
      activeAt: item.lastActive,
      profile,
      lineageRoot: item.lineageRoot,
      pinned: item.pinned ?? false,
      unread: item.unread,
      readAt: item.readAt
    },
    skip
  }
}
