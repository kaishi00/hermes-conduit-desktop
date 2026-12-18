import { useEffect } from 'react'
import { hostState } from '../plugins/sdk'

/**
 * What Hermes Desktop plugins read of the chat on screen (`host.state`,
 * plugins/sdk.ts), written by every window that draws one: the main window
 * (App) and a chat window or docked chat pane (ChatWindow, issue 2076).
 */
export interface HostChatState {
  /** The open chat's profile, as `host.state.profile` reports it. */
  profile: string
  /** The profile for `focusedSessionProfile` and `focusedSessionOwner` (the selected chat's, else the chat's). */
  focusedProfile: string
  /** The dashboard this window shows. */
  connectionId: string
  liveId: string | null
  storedId: string | null
  cwd: string | null
  model: string | null
  running: boolean
  awaitingFirstReply: boolean
  usage: unknown
}

export function useHostChatState(state: HostChatState): void {
  const { profile, focusedProfile, connectionId, liveId, storedId, cwd, model, running, awaitingFirstReply, usage } = state
  useEffect(() => {
    hostState.profile.set(profile)
    hostState.activeSessionId.set(liveId)
    hostState.focusedSessionId.set(liveId)
    hostState.focusedStoredSessionId.set(storedId)
    hostState.focusedSessionProfile.set(storedId ? focusedProfile : null)
    hostState.focusedSessionOwner.set(storedId ? { connectionId, profile: focusedProfile } : null)
    hostState.cwd.set(cwd)
    hostState.model.set(model)
    hostState.busy.set(running)
    hostState.busyBySession.set(liveId && running ? { [liveId]: true } : {})
    hostState.awaitingResponse.set(awaitingFirstReply)
    hostState.focusedUsage.set(usage)
  }, [profile, focusedProfile, connectionId, liveId, storedId, cwd, model, running, awaitingFirstReply, usage])
}
