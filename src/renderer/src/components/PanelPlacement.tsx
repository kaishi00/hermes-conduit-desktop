import { useLayoutEffect, useRef, useState } from 'react'
import { t } from '@shared/i18n'
import { clampWidth, readWidth, writeWidth } from '../state/columnWidths'
import { ColumnDivider } from './ColumnDivider'
import type { HeaderMenuItem } from './HeaderMenu'

const placementKey = 'conduit.panelAboveChat'
const row = { key: 'conduit.panelHeight', min: 1, max: 8192 }

function readAbove() {
  try {
    return localStorage.getItem(placementKey) === '1'
  } catch {
    return false
  }
}

/** Each window starts with the last layout picked on this device. Changing it
 * doesn't remount either the chat or the panel, including the native browser. */
export function usePanelPlacement(enabled = true) {
  const [above, setAbove] = useState(() => enabled && readAbove())
  function toggle() {
    setAbove(!above)
    try {
      if (above) localStorage.removeItem(placementKey)
      else localStorage.setItem(placementKey, '1')
    } catch {
      // Keep this window's choice until it closes.
    }
  }
  return {
    menu: (items?: HeaderMenuItem[]) => [
      { key: 'panel-placement', label: above ? t('Show panels beside chat') : t('Show panels above chat'), onClick: toggle },
      ...(items ?? [])
    ],
    divider: enabled && above ? <PanelHeight /> : null
  }
}

function PanelHeight() {
  const holder = useRef<HTMLDivElement>(null)
  const [room, setRoom] = useState(0)
  const [stored, setStored] = useState(() => readWidth(row))
  const [live, setLive] = useState<number | null>(null)
  // The host can have a title bar or a connection banner. Measure the
  // remaining space, keeping room for the chat's header and composer.
  useLayoutEffect(() => {
    const line = holder.current!
    const host = line.parentElement!
    const measure = () => setRoom(Math.max(1, host.clientHeight - line.offsetHeight))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(host)
    // The row disappears when the last panel closes, even if the window stays the same size.
    observer.observe(line)
    return () => observer.disconnect()
  }, [])
  const min = Math.max(1, Math.min(180, Math.floor(room * 0.4)))
  const bounds = { ...row, min, max: Math.max(min, room - 240) }
  const height = clampWidth(live ?? stored ?? room / 2, bounds)
  useLayoutEffect(() => {
    const host = holder.current!.parentElement!
    host.style.setProperty('--panel-height', height + 'px')
    return () => {
      host.style.removeProperty('--panel-height')
    }
  }, [height])

  return (
    <div className="panel-height" ref={holder}>
      <ColumnDivider
        horizontal
        label={t('Panel height')}
        bounds={bounds}
        sign={1}
        width={height}
        onLive={setLive}
        onCommit={next => {
          setLive(null)
          setStored(next)
          writeWidth(row, next)
        }}
      />
    </div>
  )
}
