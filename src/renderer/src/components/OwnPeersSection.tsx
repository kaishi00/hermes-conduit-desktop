import { useEffect, useRef, useState } from 'react'
import { t } from '@shared/i18n'
import { gateway } from '../gateway'
import { linksMessage } from '../state/roomLinks'
import { ownPeerName, ownPeersClient, type RoomOwnPeer } from '../state/roomOwnPeers'

const client = ownPeersClient((method, path, body, timeoutMs) => gateway.http(method, path, body, timeoutMs))

/**
 * Settings > Multiplayer's Your other Hermes (the phone's OwnPeersSection,
 * notifier#1644): the Hermes peers in rooms this Hermes hosts, each marked as
 * yours or not, one change at a time. Hidden while there are none.
 */
export function OwnPeersSection({ host }: { host: string }) {
  const [loaded, setLoaded] = useState<{ key: string; peers: RoomOwnPeer[] } | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [changing, setChanging] = useState<string | null>(null)
  const current = useRef(host)
  current.current = host
  // Bumped by each read and each saved mark, so a read that started before a mark was saved can't put the old
  // mark back.
  const generation = useRef(0)

  const load = async (at: string) => {
    setLoadError(null)
    const started = ++generation.current
    try {
      const peers = await client.list()
      if (at === current.current && started === generation.current) setLoaded({ key: at, peers })
    } catch (error) {
      if (at === current.current && started === generation.current) setLoadError(t('Could not read your other Hermes: {reason}', { reason: linksMessage(error) }))
    }
  }

  useEffect(() => {
    // Another Hermes: the last one's error and its save in flight aren't this one's.
    setActionError(null)
    setChanging(null)
    void load(host)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [host])

  const change = async (peer: RoomOwnPeer, own: boolean) => {
    if (changing || own === peer.own) return
    const at = host
    setChanging(peer.id)
    setActionError(null)
    try {
      const marked = await client.set(peer.id, own)
      // Only a save that still owns the view: one for another Hermes must not drop that Hermes' read.
      if (at === current.current) generation.current++
      setLoaded(prior => (prior && prior.key === at && at === current.current ? { key: at, peers: prior.peers.map(p => (p.id === peer.id ? { ...p, own: marked } : p)) } : prior))
    } catch (error) {
      if (at === current.current) {
        setActionError(t('Could not change {name}: {reason}', { name: ownPeerName(peer), reason: linksMessage(error) }))
        // The mark may have been saved before the answer was lost: show what the plugin keeps now, with the
        // switches held until it's read, so another save can't drop that read.
        await load(at)
      }
    } finally {
      if (at === current.current) setChanging(prior => (prior === peer.id ? null : prior))
    }
  }

  const shown = loaded?.key === host ? loaded.peers : null
  if (shown && !shown.length && !loadError) return null

  return (
    <section className="pset-section">
      <h2>{t('Your other Hermes')}</h2>
      <p className="meta">
        {t("Hermes that joined rooms this Hermes hosts through Hermes' own peering. Mark the ones that are yours: a room with only your own Hermes runs here without your room rules. Each Hermes keeps its own marks.")}
      </p>
      {shown ? (
        shown.map(peer => (
          <div key={peer.id} className="link-row">
            <label className="toggle">
              <input
                type="checkbox"
                role="switch"
                checked={peer.own}
                disabled={!!changing}
                aria-description={t('Marks this Hermes as yours')}
                onChange={e => void change(peer, e.target.checked)}
              />
              <span>
                <strong>{ownPeerName(peer)}</strong>
                {changing === peer.id ? <span className="meta"> {t('Working…')}</span> : null}
                {peer.rooms.length ? <span className="meta"> {t('In {rooms}', { rooms: peer.rooms.join(', ') })}</span> : null}
              </span>
            </label>
          </div>
        ))
      ) : loadError ? null : (
        <p className="meta">{t('Loading…')}</p>
      )}
      {loadError ? (
        <>
          <p className="error-text">{loadError}</p>
          <button className="secondary" disabled={!!changing} onClick={() => void load(host)}>
            {t('Try again')}
          </button>
        </>
      ) : null}
      {actionError ? <p className="error-text">{actionError}</p> : null}
    </section>
  )
}
