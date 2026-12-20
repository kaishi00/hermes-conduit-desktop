import { useLayoutEffect, useRef, useState } from 'react'
import { t } from '../../../shared/i18n'
import { guestsClient, type GuestsClient, type GuestsHttp } from './guests'
import { STATUS_PATH, pluginStatus } from './plugin'
import type { Http } from './roomLinks'
import { ROOM_DASHBOARD_PROFILES_CAPABILITY, roomSetupClient } from './roomSetup'

type Setup = ReturnType<typeof roomSetupClient>
export type OwnerClient = GuestsClient & { host: string; setup: Setup }

/** One host-pinned transport for both setup and sharing. A kept dashboard has
 * its own capability list; never borrow the shown dashboard's profile routing. */
export function ownerClient(host: string, http: GuestsHttp & Http, capabilities?: readonly string[]): OwnerClient {
  const build = (caps: readonly string[]) => roomSetupClient(http, caps.includes(ROOM_DASHBOARD_PROFILES_CAPABILITY), true)
  let client = capabilities && build(capabilities)
  let loading: Promise<Setup> | undefined
  async function read() {
    const status = pluginStatus(await http('GET', STATUS_PATH))
    if (status.state !== 'reported') throw new Error(t('Could not check sharing'))
    return build(status.capabilities)
  }
  return {
    ...guestsClient(http), host,
    setup: {
      async state(profile) {
        client ??= await (loading ??= read().finally(() => { loading = undefined }))
        return client.state(profile)
      },
      async setUp(...args) {
        if (!client) throw new Error(t('Could not check sharing'))
        return client.setUp(...args)
      },
    },
  }
}

type Status = 'checking' | 'ready' | 'blocked' | 'unknown'

/** Checks are advisory until submit. A later check for the same bot, a new
 * selection/roster or leaving the sheet invalidates even a successful read. */
export function useGuestReadiness(client: OwnerClient, profiles: string[], roster: string[]) {
  const scope = JSON.stringify([client.host, profiles, roster])
  const [rows, setRows] = useState(new Map<string, Status>())
  const active = useRef(new Map<string, symbol>())
  const live = useRef('')
  const known = (id: string) => !!client.host && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(id) && roster.includes(id)
  const status = (id: string): Status => known(id) ? rows.get(id) ?? 'checking' : 'unknown'

  async function check(ids: string[]) {
    if (!ids.length || live.current !== scope) return 'unknown' as const
    const token = Symbol()
    const unique = [...new Set(ids)]
    const current = (id: string) => active.current.get(id) === token
    const mark = (id: string, value: Status) => setRows(before => new Map(before).set(id, value))
    const results = await Promise.all(unique.map(async id => {
      active.current.set(id, token)
      if (!known(id)) return 'unknown' as const
      mark(id, 'checking')
      let value: Status
      try {
        const state = await client.setup.state(id)
        value = state.ready ? 'ready' : 'blocked'
      } catch {
        value = 'unknown'
      }
      if (current(id)) mark(id, value)
      return value
    }))
    if (!unique.every(current) || results.includes('unknown')) return 'unknown' as const
    return results.includes('blocked') ? 'blocked' as const : 'ready' as const
  }

  useLayoutEffect(() => {
    live.current = scope
    setRows(new Map())
    void check(profiles)
    return () => {
      live.current = ''
      active.current.clear()
    }
    // The caller rebuilds arrays on render. Scope contains their values.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope])
  return { check, status, known, ready: profiles.length > 0 && profiles.every(id => status(id) === 'ready') }
}
