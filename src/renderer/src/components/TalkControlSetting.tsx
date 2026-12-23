import { useEffect, useId, useRef, useState } from 'react'
import { t } from '@shared/i18n'
import { canRunTalkPreview } from '../state/talkPreview'
/** Local offline hold/release. Speech is a draft only, never an approval. */
export function TalkControlSetting() {
  const [phase, setPhase] = useState<'idle' | 'opening' | 'listening' | 'transcribing'>('idle')
  const [command, setCommand] = useState('')
  const countHint = useId()
  const editor = useRef<HTMLTextAreaElement>(null)
  const [app, setApp] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState('')
  const [preview, setPreview] = useState<{ command: string; app: string } | null>(null)
  const active = useRef<symbol | null>(null)
  const [keepModel, setKeepModel] = useState(false)
  const [scope] = useState(() => crypto.randomUUID())
  const modelMayBeReady = useRef(false)
  function clearWarm() {
    if (!modelMayBeReady.current) return
    modelMayBeReady.current = false
    window.conduit.wake.localTalk(scope, 'clear-warm', scope)
  }
  const take = useRef<{ id: string; owner: number | string; phase: 'opening' | 'listening' | 'transcribing' } | null>(null)
  function cancelTake() {
    const held = take.current
    if (!held) return false
    take.current = null
    window.conduit.wake.localTalk(held.id, 'cancel')
    setPhase('idle')
    return true
  }
  useEffect(() => {
    function cancelCapture() { cancelTake(); clearWarm() }
    function cancelAll() {
      active.current = null
      setBusy(false)
      setPreview(null)
      cancelCapture()
    }
    const offSpeech = window.conduit.wake.onLocalTalk(event => {
      const held = take.current
      if (!held || held.id !== event.id) return
      if (event.kind === 'listening' && held.phase === 'opening') {
        held.phase = 'listening'
        setPhase('listening')
      } else if (event.kind === 'words' && held.phase === 'transcribing') {
        take.current = null
        setPhase('idle')
        const words = event.text.trim()
        if (words) setCommand(words.slice(0, 2100))
        else setResult(t('No words heard. Hold to talk again.'))
      } else if (event.kind === 'ended') {
        take.current = null
        setPhase('idle')
        setResult(event.reason === 'missing' ? t('Install a speech model in Wake phrase to use Talk offline.')
          : event.reason === 'busy' ? t('The local microphone is busy. Try again.')
          : t('Local speech stopped. Check the microphone and your installed speech model, then try again.'))
      }
    })
    window.addEventListener('blur', cancelCapture)
    const unsubscribe = window.conduit.pcControl.onStopped(cancelAll)
    return () => {
      active.current = null
      window.removeEventListener('blur', cancelCapture)
      unsubscribe()
      offSpeech()
      cancelCapture()
    }
  }, [])

  function begin(owner: number | string) {
    if (busy || active.current || take.current) return
    const id = crypto.randomUUID()
    take.current = { id, owner, phase: 'opening' }
    setPhase('opening')
    setResult('')
    setPreview(null)
    // Only fresh, nonempty words replace the draft. A new hold still invalidates Preview.
    modelMayBeReady.current = keepModel
    window.conduit.wake.localTalk(id, 'hold', scope, keepModel)
  }
  function release(owner: number | string) {
    const held = take.current
    if (!held || held.owner !== owner || held.phase === 'transcribing') return
    if (held.phase === 'opening') {
      cancelTake()
      setResult(t('Released too early. Hold until “{listening}” appears, then speak.', { listening: t('Listening') }))
      return
    }
    held.phase = 'transcribing'
    setPhase('transcribing')
    window.conduit.wake.localTalk(held.id, 'release')
  }
  function lose(owner?: number) {
    const held = take.current
    if (held && held.phase !== 'transcribing' && (owner === undefined || held.owner === owner)) cancelTake()
  }
  function editCommand(text: string) {
    setCommand(text)
    setPreview(null)
    setResult('')
  }
  // This is a draft edit only. Never infer a number or change the command grammar.
  const missingCount = !busy && phase === 'idle'
    ? /^scroll (up|down) (to|for) (steps|times|pages)[.!]?$/.exec(command.trim().toLowerCase())
    : null
  async function invoke(mode: 'dry-run' | 'live') {
    const input = { command: command.trim(), app: app.trim() }
    if (!input.command || !input.app || missingCount || active.current || take.current || phase !== 'idle') return
    if (mode === 'live' && (preview?.command !== input.command || preview?.app !== input.app)) return
    const ticket = Symbol()
    active.current = ticket
    setBusy(true)
    setPreview(null)
    setResult('')
    try {
      const response = await window.conduit.pcControl.talk({ text: input.command, app: input.app, mode })
      if (active.current !== ticket) return
      if (response.route === 'hermes') {
        setResult(t('Not an instant command. Paste it into Hermes chat to continue.'))
      } else {
        setResult(typeof response.message === 'string' ? response.message : t('Couldn’t run that command.'))
        if (mode === 'dry-run' && canRunTalkPreview(response)) setPreview(input)
      }
    } catch {
      if (active.current === ticket) setResult(t('Couldn’t run that command.'))
    } finally {
      if (active.current === ticket) { active.current = null; setBusy(false) }
    }
  }
  return (
    <>
      <dt data-setting="browser.pcTalk">{t('Talk, it clicks')}</dt>
      <dd>
        <p className="meta">{t('Hold to talk offline. Audio stays on this device. Review the text before running.')}</p>
        <label>
          {t('Target app')}
          <input type="text" maxLength={120} value={app} disabled={busy} placeholder="Safari"
            onChange={event => {
              const target = event.target.value
              setApp(target)
              if (app.trim() === target.trim()) return
              // Local takes still belong to the target chosen before pressing Hold.
              const interrupted = cancelTake()
              clearWarm()
              setPreview(null)
              setResult(interrupted ? t('Target changed. Hold to talk again.') : '')
            }} />
        </label>
        <button className="secondary" type="button" aria-pressed={phase === 'opening' || phase === 'listening'}
          aria-disabled={busy || phase === 'transcribing'}
          onPointerDown={event => {
            if (event.button !== 0 || !event.isPrimary) return
            try { event.currentTarget.setPointerCapture(event.pointerId) } catch { return }
            begin(event.pointerId)
          }}
          onPointerUp={event => release(event.pointerId)}
          onPointerCancel={event => lose(event.pointerId)}
          onLostPointerCapture={event => lose(event.pointerId)}
          onKeyDown={event => {
            if (event.key === 'Escape') { event.preventDefault(); cancelTake(); return }
            if (event.key !== ' ' && event.key !== 'Enter') return
            event.preventDefault()
            if (!event.repeat) begin(event.key)
          }}
          onKeyUp={event => {
            if (event.key !== ' ' && event.key !== 'Enter') return
            event.preventDefault()
            release(event.key)
          }}
          onBlur={() => lose()}>
          {phase === 'opening' ? t('Opening local speech…') : phase === 'listening' ? t('Release to transcribe') : phase === 'transcribing' ? t('Transcribing') : t('Hold to talk')}
        </button>
        <label className="meta">
          <input type="checkbox" checked={keepModel} disabled={phase !== 'idle'} onChange={event => {
            const on = event.target.checked
            setKeepModel(on)
            if (!on) clearWarm()
          }} />
          {t('Keep the local model ready for up to 45 seconds (microphone off)')}
        </label>
        {phase !== 'idle' && <button className="secondary" type="button" onClick={cancelTake}>{t('Cancel')}</button>}
        <p className="meta">{t('On macOS, try “click Play” with the exact app and button names. Conduit outlines the button and asks before clicking.')}</p>
        <label>
          {t('Command')}
          <textarea ref={editor} maxLength={2100} value={command} disabled={busy || phase !== 'idle'}
            aria-describedby={missingCount ? countHint : undefined} onChange={event => editCommand(event.target.value)} />
        </label>
        {missingCount && <>
          <p className="meta" id={countHint} aria-live="polite">
            {t('Choose a scroll count to replace “{word}”, then preview.', { word: missingCount[2] })}
          </p>
          <div role="group" aria-labelledby={countHint} style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {['one', 'two', 'three', 'four', 'five'].map((count, index) => {
              const unit = missingCount[3]
              const text = `scroll ${missingCount[1]} ${count} ${index === 0 ? unit.slice(0, -1) : unit}`
              return <button key={count} type="button" className="secondary" title={text} onClick={() => {
                if (take.current || active.current) return
                editCommand(text)
                editor.current?.focus()
              }}>{index + 1}</button>
            })}
          </div>
        </>}
        <button className="secondary" type="button" disabled={!app.trim() || !command.trim() || !!missingCount || busy || phase !== 'idle'} onClick={() => void invoke('dry-run')}>{t('Preview')}</button>
        <button className="primary" type="button" disabled={!preview || busy || phase !== 'idle'} onClick={() => void invoke('live')}>{t('Run')}</button>
        {busy && <button className="secondary" type="button" onClick={() => window.conduit.pcControl.stop()}>{t('Stop')}</button>}
        <p className="meta" role="status">{phase === 'listening' ? t('Listening') : result}</p>
      </dd>
    </>
  )
}
