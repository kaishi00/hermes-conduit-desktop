import { useEffect, type MutableRefObject } from 'react'
import { dockedChatUrl } from '@shared/chatWindows'
import { IPC, type ChatWindowRequest } from '@shared/ipc'
import { dockedChatGone } from '../state/keptHosts'
import { coverPoints, drawnBox, OVER_PAGE, reachesOver } from '../state/sharedBrowser'

/** Another combined dashboard's chat, opened in the main window's chat pane. */
export type DockedChat = ChatWindowRequest & { host: string }

/** What the main window uses of Electron's <webview>: telling its page something. */
export type DockedFrame = HTMLElement & { send(channel: string, ...args: unknown[]): Promise<void> | void }

/** Tells the docked chat's page whether Chats is on screen, so it notifies while it isn't. */
export function tellDockedShown(frame: DockedFrame | null, shown: boolean): void {
  try {
    frame?.send(IPC.dockedShown, shown)
  } catch {
    // Not attached yet: dom-ready tells it.
  }
}

/** Tells the docked chat's page the Live call shortcut points at it: it starts the call in its own chat. False when the page isn't there. */
export async function tellDockedLiveCall(frame: DockedFrame | null): Promise<boolean> {
  if (!frame) return false
  try {
    await frame.send(IPC.menu, 'live-call')
    return true
  } catch {
    // Not attached yet: the page's own key listener can still start it when it has focus.
    return false
  }
}

/** Passes ⌘⇧R to the docked chat's page, whose composer records (state/recordKey.ts). False when the page isn't there. */
export async function tellDockedRecord(frame: DockedFrame | null): Promise<boolean> {
  if (!frame) return false
  try {
    await frame.send(IPC.menu, 'record')
    return true
  } catch {
    return false
  }
}

/**
 * Another combined dashboard's chat opened in place (the phone's no-switch
 * open, stage 2): a far Chats row, a far bot's Bot Chat or a far wait opens
 * here, in the chat pane, with no switch, so the dashboard on screen, its
 * lists and a call in progress stay as they are. The pane is the chat
 * window's page in a frame of its own, on that dashboard's kept connection
 * (the main process routes its calls, events and requests there), so it is
 * the whole chat a chat window is. Another chat of the same dashboard points
 * the frame at it with no reload; the parent keys the pane by dashboard.
 * The parent holds `frame` and tells it as Chats shows or goes (this pane
 * isn't rendered again while Chats is away); `shown` is read as the page loads
 * and whenever the page asks. A call in the docked chat runs in its page, on
 * its dashboard; the pane passes on its start and end.
 */
export function DockedChatPane({
  chat,
  frame,
  shown,
  onMoved,
  onCall
}: {
  chat: DockedChat
  frame: MutableRefObject<DockedFrame | null>
  shown: MutableRefObject<boolean>
  /** The chat opened in a window of its own from the pane's header. */
  onMoved: () => void
  /** A call started (true) or ended (false) in the docked chat, which runs it on its own dashboard. */
  onCall: (calling: boolean) => void
}) {
  useEffect(() => {
    const el = frame.current
    if (!el) return
    const tell = () => tellDockedShown(el, shown.current)
    const heard = (event: Event) => {
      const { channel, args } = event as Event & { channel?: string; args?: unknown[] }
      if (channel !== IPC.dockedToPane) return
      if (args?.[0] === 'moved') onMoved()
      else if (args?.[0] === 'ask') tell()
      else if (args?.[0] === 'calling') onCall(true)
      else if (args?.[0] === 'call-ended') onCall(false)
      else if (args?.[0] === 'gone') {
        dockedChatGone(chat)
      }
    }
    el.addEventListener('dom-ready', tell)
    el.addEventListener('ipc-message', heard)
    return () => {
      el.removeEventListener('dom-ready', tell)
      el.removeEventListener('ipc-message', heard)
    }
  }, [frame, shown, onMoved, onCall, chat.id, chat.host])
  // The frame goes with its call: the main window hears it ended.
  useEffect(() => () => onCall(false), [onCall])
  useFrameAt(frame)
  return (
    <main className="docked-chat" aria-label={chat.title}>
      <webview ref={frame as React.Ref<HTMLElement>} className="docked-chat-frame" src={dockedChatUrl(window.location.href, chat)} />
    </main>
  )
}

/** The frame's page, once it has one: Electron's id for it. */
function frameId(el: HTMLElement): number | null {
  try {
    const id = (el as HTMLElement & { getWebContentsId(): number }).getWebContentsId()
    return Number.isInteger(id) ? id : null
  } catch {
    // Not attached yet.
    return null
  }
}

/**
 * Tells the main process where the frame sits in this window and whether anything of the window is drawn over it,
 * as it moves: the docked chat's browser lays its page beside the chat there, as a chat window's does (desktop#1088).
 */
function useFrameAt(frame: MutableRefObject<DockedFrame | null>): void {
  useEffect(() => {
    let tick = 0
    let last = ''
    let checked = 0
    let covered = false
    let told: number | null = null
    const step = (now: number) => {
      tick = requestAnimationFrame(step)
      // Hidden with the rest of the app and already said so: nothing to measure until it shows.
      if (last === 'hidden' && document.visibilityState === 'hidden') return
      const el = frame.current
      const id = el ? frameId(el) : null
      if (told !== null && id !== told) {
        window.conduit.browser.frameAt(told, null)
        told = null
        last = ''
      }
      if (!el || id === null) return
      const rect = el.getBoundingClientRect()
      const hidden = document.visibilityState === 'hidden' || rect.width < 1 || rect.height < 1
      if (!hidden && now - checked > 120) {
        checked = now
        covered =
          coverPoints(rect).some(([x, y]) => {
            const top = document.elementFromPoint(x, y)
            return !!top && top !== el && !el.contains(top)
          }) ||
          [...document.querySelectorAll(OVER_PAGE)].some(over => !over.contains(el) && over.checkVisibility({ visibilityProperty: true }) && reachesOver(rect, drawnBox(over)))
      }
      const at = { x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height), covered }
      const said = hidden ? 'hidden' : `${at.x},${at.y},${at.width},${at.height},${covered}`
      if (said === last) return
      last = said
      told = id
      window.conduit.browser.frameAt(id, hidden ? null : at)
    }
    tick = requestAnimationFrame(step)
    return () => {
      cancelAnimationFrame(tick)
      if (told !== null) window.conduit.browser.frameAt(told, null)
    }
  }, [frame])
}
