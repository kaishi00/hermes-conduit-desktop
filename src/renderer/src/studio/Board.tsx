/**
 * The Board: the film's beats in order, each with what happens, the shelf
 * pictures it leans on, and how far the scene that makes it got. Agents lay
 * it out (studio_board); the person points at a beat and says what should
 * change, which goes into their changes like any other. Useful, never
 * required: a production can start from footage or a photo and a chat.
 */
import { useState } from 'react'
import type { Beat, ChangeKind, StudioView } from '@shared/studio'
import { STUDIO_FPS, studioFileUrl } from '@shared/studio'
import { t } from '@shared/i18n'
import { host } from './api'
import { KindSwitch } from './KindSwitch'

const PICTURE = /\.(png|jpe?g|webp|gif)$/i

function sceneState(v: StudioView, b: Beat): { word: string; tone: string; still: string | null } {
  if (!b.scene) return { word: t('not made yet'), tone: 'planned', still: null }
  const sc = v.scenes[b.scene]
  const inCut = v.plan.scenes.some(x => x.id === b.scene)
  const render = sc?.renders.at(-1)
  const still = render ? studioFileUrl(v, render.file) : null
  if (!sc) return { word: inCut ? t('in the plan, not rendered yet') : t('not made yet'), tone: 'planned', still }
  if (sc.approved && sc.approved === sc.hash) return { word: t('v{version}, approved', { version: sc.version }), tone: 'approved', still }
  if (sc.error) return { word: t('v{version}, didn’t render', { version: sc.version }), tone: 'error', still }
  return { word: `v${sc.version}`, tone: render?.hash === sc.hash ? 'made' : 'rendering', still }
}

export function Board({ v, to, onScene }: { v: StudioView; to?: string; onScene: (scene: string) => void }) {
  const [picked, setPicked] = useState<string | null>(null)
  const [kind, setKind] = useState<ChangeKind>('change')
  const [text, setText] = useState('')
  const [hint, setHint] = useState('')
  const beat = v.board.find(b => b.id === picked) ?? null

  if (!v.board.length)
    return (
      <div className="board dim empty">
        {t('No Board yet. It’s there when you want to plan first: ask an agent to lay out the beats, with the references you have on the shelf. You can also start straight from footage or a photo.')}
      </div>
    )

  const add = async (now: boolean) => {
    if (!beat) return setHint(t('Pick a beat first'))
    if (kind === 'change' && !text.trim()) return setHint(t('Write what should change'))
    if (now && !to) return setHint(t('No agent to send it to yet'))
    const r = await host().act(v.id, { op: 'change', where: 'board', beat: beat.id, kind, text, now, to })
    if (r.error) return setHint(r.error)
    setText('')
    setHint('')
  }

  const shelfOf = (slot: string) => v.shelf.filter(x => x.slot === slot).at(-1)
  return (
    <div className="board">
      <div className="beats">
        {v.board.map((b, i) => {
          const s = sceneState(v, b)
          return (
            <div
              key={b.id}
              role="button"
              tabIndex={0}
              aria-pressed={picked === b.id}
              className={`beat ${s.tone}${picked === b.id ? ' on' : ''}`}
              onClick={() => setPicked(picked === b.id ? null : b.id)}
              onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), setPicked(picked === b.id ? null : b.id))}
            >
              <div className="still">
                {s.still ? (
                  <video src={`${s.still}#t=${(1 / STUDIO_FPS) * 15}`} preload="metadata" muted playsInline />
                ) : (
                  (() => {
                    const ref = (b.refs ?? []).map(shelfOf).find(x => x && PICTURE.test(x.file))
                    const url = ref ? studioFileUrl(v, ref.file) : null
                    return url ? <img src={url} alt="" /> : <span className="n">{i + 1}</span>
                  })()
                )}
              </div>
              <div className="words">
                <b>{b.title}</b>
                {b.what ? <span className="beat-what">{b.what}</span> : null}
                <span className={`state ${s.tone}`}>
                  {b.scene ? `${b.scene} · ` : ''}
                  {s.word}
                </span>
                {b.refs?.length ? (
                  <span className="refs">
                    {b.refs.map(r => {
                      const e = shelfOf(r)
                      const url = e && PICTURE.test(e.file) ? studioFileUrl(v, e.file) : null
                      return url ? <img key={r} src={url} alt={r} title={r} /> : <span key={r} className="chip">{r}</span>
                    })}
                  </span>
                ) : null}
              </div>
            </div>
          )
        })}
      </div>
      <div className="compose">
        <KindSwitch kind={kind} onKind={setKind} />
        <span className="what">{hint || (beat ? beat.title : t('Pick a beat to say what should change there'))}</span>
        {beat?.scene && v.scenes[beat.scene] ? <button onClick={() => onScene(beat.scene!)}>{t('Open on Stage')}</button> : null}
        <input
          value={text}
          placeholder={t('What should change in this beat? Enter adds it to your changes')}
          onChange={e => setText(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') void add(e.ctrlKey || e.metaKey)
          }}
        />
        <button className="on" onClick={() => void add(false)}>
          {t('Add')}
        </button>
        <button title={t('Ctrl+Enter: the agent gets it right away')} onClick={() => void add(true)}>
          {t('Send now')}
        </button>
      </div>
    </div>
  )
}
