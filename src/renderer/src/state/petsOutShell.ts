import { useEffect } from 'react'

/**
 * Closes the popped-out pet windows when the shell itself goes (signed out, locked, failed).
 *
 * A dashboard switch also remounts the keyed `Shell` in App.tsx, but the shell stays shown, so the windows are
 * kept: the next list names the new dashboard (`host` in PetOut), which is how a reused window hears the switch.
 * Clearing them on every remount would destroy and reload each window instead.
 */
export function usePetsOutWhileShellGone(inShell: boolean): void {
  useEffect(() => {
    if (!inShell) window.conduit.setPetsOut?.([])
  }, [inShell])
}
