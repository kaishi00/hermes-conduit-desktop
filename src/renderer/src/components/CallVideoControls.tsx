import { useEffect, useRef, useState } from 'react'
import { t } from '@shared/i18n'
import { Icon } from './icons'
import type { LiveVideoSource } from '../state/localLiveVideo'

/**
 * 1 fps live video control and preview tile for vision-capable Local Live calls:
 * offers Share camera or Share screen from an accessible menu, and stops with
 * one click when active.
 */
export function CallVideoButton({
  activeSource,
  disabled,
  buttonRef,
  onStart,
  onStop
}: {
  activeSource: LiveVideoSource | null
  disabled?: boolean
  buttonRef?: React.RefObject<HTMLButtonElement | null>
  onStart: (source: LiveVideoSource) => void
  onStop: () => void
}) {
  const [menu, setMenu] = useState(false)
  useEffect(() => {
    if (!menu) return
    const close = () => setMenu(false)
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close()
    window.addEventListener('click', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [menu])

  const active = activeSource !== null
  const label = active ? t('Stop live video') : t('Start live video')

  return (
    <span className="call-picture call-video-control">
      <button
        ref={buttonRef}
        className={`voice-call-round${active ? ' on' : ''}`}
        aria-label={label}
        title={label}
        aria-pressed={active ? true : undefined}
        aria-haspopup={active ? undefined : 'menu'}
        aria-expanded={active ? undefined : menu}
        disabled={disabled}
        onClick={e => {
          e.stopPropagation()
          if (active) onStop()
          else setMenu(open => !open)
        }}
      >
        <Icon name={activeSource === 'screen' ? 'screen' : 'video'} />
      </button>
      {!active && menu ? (
        <div className="host-menu message-menu call-picture-menu" role="menu">
          <button
            role="menuitem"
            onClick={() => {
              setMenu(false)
              onStart('camera')
            }}
          >
            {t('Share camera')}
          </button>
          <button
            role="menuitem"
            onClick={() => {
              setMenu(false)
              onStart('screen')
            }}
          >
            {t('Share screen')}
          </button>
        </div>
      ) : null}
    </span>
  )
}

export function CallVideoPreview({
  stream,
  source,
  focusTargetRef,
  onStop
}: {
  stream: MediaStream | null
  source: LiveVideoSource | null
  focusTargetRef?: React.RefObject<HTMLElement | null>
  onStop: () => void
}) {
  const videoRef = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const el = videoRef.current
    if (!el) return
    try {
      el.srcObject = stream
      if (stream) void Promise.resolve(el.play()).catch(() => undefined)
    } catch {
      /* synthetic test stream */
    }
  }, [stream])

  if (!stream || !source) return null
  return (
    <div className="call-video-preview" role="group" aria-label={t('Live video')}>
      <video ref={videoRef} className="call-video-thumb" muted playsInline autoPlay />
      <div className="call-video-meta">
        <span className="call-video-badge">{t('Live video')}</span>
        <span className="meta">{source === 'screen' ? t('Share screen') : t('Share camera')} · 1 fps</span>
      </div>
      <button
        className="secondary"
        aria-label={t('Stop live video')}
        onClick={() => {
          onStop()
          focusTargetRef?.current?.focus()
          queueMicrotask(() => focusTargetRef?.current?.focus())
        }}
      >
        {t('Stop live video')}
      </button>
    </div>
  )
}
