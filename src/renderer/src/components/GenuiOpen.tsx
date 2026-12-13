import { t } from '@shared/i18n'
import { createContext, useContext, useEffect, useRef, useState } from 'react'
import type { GenuiOpenRequest } from '@shared/ipc'
import { usePageTheme } from '../state/pageTheme'
import { sampleGenuiSlot } from '../state/genuiInlineSlot'
import { genuiInlineHeight } from '../../../shared/genuiInline'

export const GenuiOwner = createContext<{ host: string; profile: string; conversation: string } | null>(null)
export const GenuiAssistant = createContext(false)

/** Only a settled assistant reply in an explicitly identified transcript may
 * ask the main process for the drawing. The ordinary fallback is always kept. */
export function GenuiOpen({ board }: { board: string }) {
  const owner = useContext(GenuiOwner)
  const assistant = useContext(GenuiAssistant)
  const theme = usePageTheme()
  const host = owner?.host, profile = owner?.profile, conversation = owner?.conversation
  const active = useRef<string | null>(null)
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const [inlineToken, setInlineToken] = useState<string | null>(null)
  const [height, setHeight] = useState(240)
  const slot = useRef<HTMLSpanElement>(null)
  useEffect(() => window.conduit.onGenuiInlineClosed?.(token => {
    if (active.current !== token) return
    active.current = null; setInlineToken(null); setPending(false); setFailed(true)
  }), [])
  useEffect(() => {
    if (!inlineToken) return
    const token = inlineToken
    let live = true, last = 0, frame = 0, suspended = 0
    const report = (sample: ReturnType<typeof sampleGenuiSlot>) => window.conduit.genuiLayout?.(token, sample)
    const hide = () => { suspended = performance.now() + 150; report(null) }
    const stopHeight = window.conduit.onGenuiHeight?.((ownerToken, raw) => {
      if (!live || ownerToken !== token || active.current !== token) return
      const next = genuiInlineHeight(raw)
      if (next !== null) setHeight(next)
    })
    const tick = (now: number) => {
      if (!live || active.current !== token) return
      if (now - last >= 100) {
        last = now
        report(slot.current && now >= suspended ? sampleGenuiSlot(slot.current) : null)
      }
      frame = requestAnimationFrame(tick)
    }
    // Invalidate on host input and geometry changes before sampling again.
    const events = ['scroll', 'resize', 'pointerdown', 'wheel', 'keydown', 'visibilitychange'] as const
    for (const event of events) window.addEventListener(event, hide, true)
    document.addEventListener('visibilitychange', hide)
    const observer = new MutationObserver(hide)
    observer.observe(document.body, { subtree: true, childList: true, attributes: true })
    frame = requestAnimationFrame(tick)
    return () => {
      live = false; cancelAnimationFrame(frame); stopHeight?.(); observer.disconnect(); report(null)
      for (const event of events) window.removeEventListener(event, hide, true)
      document.removeEventListener('visibilitychange', hide)
    }
  }, [inlineToken])
  useEffect(() => {
    setPending(false); setFailed(false); setInlineToken(null); setHeight(240)
    return () => {
      const token = active.current
      active.current = null
      if (token) window.conduit.genuiClose?.(token)
    }
  }, [host, profile, conversation, board, assistant])
  const openBoard = window.conduit.genuiOpen
  if (!assistant || !host || !profile || !conversation || !/^[0-9a-f]{8}$/.test(board) || !openBoard) return null
  const open = async (inline = false, remoteImages = false) => {
    if (active.current) window.conduit.genuiClose?.(active.current)
    setInlineToken(null); setHeight(240)
    const token = crypto.randomUUID()
    active.current = token
    setPending(true); setFailed(false)
    const request: GenuiOpenRequest = { host, profile, conversation, board, token }
    const ok = await openBoard(request, theme ?? undefined, inline, remoteImages).catch(() => false)
    if (active.current !== token) return
    setPending(false); setFailed(!ok); if (ok && inline) setInlineToken(token)
  }
  return <span className="desktop-card-wrap">
    <button type="button" className="secondary" disabled={pending} onClick={event => { if (event.nativeEvent.isTrusted) void open() }}>
      {pending ? t('Opening GenUI board…') : t('Open GenUI board')}
    </button>
    <button type="button" className="secondary" disabled={pending} onClick={event => {
      if (event.nativeEvent.isTrusted) void open(false, true)
    }}>{t('Open GenUI board with photos')}</button>
    {window.conduit.genuiLayout && window.conduit.onGenuiHeight ? <button type="button" className="secondary" disabled={pending} onClick={event => {
      if (!event.nativeEvent.isTrusted) return
      if (inlineToken) { active.current = null; window.conduit.genuiClose?.(inlineToken); setInlineToken(null) }
      else void open(true)
    }}>{inlineToken ? t('Close inline preview') : t('Preview inline (experimental, read only)')}</button> : null}
    {inlineToken ? <span ref={slot} style={{ display: 'block', width: '100%', height, overflow: 'hidden', boxSizing: 'border-box', background: 'var(--surface, transparent)' }}>
      <span>{t('Inline preview appears only while fully visible. Open the board in its own window for more options.')}</span>
    </span> : null}
    {failed ? <span role="status">{' '}{t('Board unavailable. Use the fallback or try again.')}</span> : null}
  </span>
}
