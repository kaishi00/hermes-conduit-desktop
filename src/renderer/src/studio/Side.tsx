/**
 * Beside the Stage and the Cut: the person's changes, collected anywhere in
 * the production and sent together (or kept as pins agents preserve, or
 * parked as "just looking"); the agents in the production and whether a
 * change reaches them at once; the notes sent and what came back; the shelf;
 * what happened.
 */
import { useState, type ReactNode } from 'react'
import { STUDIO_FPS, studioFileUrl, type Change, type StudioView } from '@shared/studio'
import { t } from '@shared/i18n'
import { host } from './api'
import { kindWord } from './KindSwitch'

const AUDIO = /^(mp3|wav|m4a|aac|ogg|flac)$/
const PICTURE = /^(png|jpe?g|webp|gif)$/

function where(ch: Change): string {
  if (ch.beat) return `${ch.beat.title} · ${t('Board@@studio')}`
  if (ch.source) {
    const s = ch.source
    const span = s.to_s > s.from_s ? `${s.from_s.toFixed(2)}–${s.to_s.toFixed(2)} s` : `${s.from_s.toFixed(2)} s`
    return `${s.name} · ${span} · ${t('Source')}`
  }
  if (ch.asset) return t('{title} v{v} · shelf', { title: ch.asset.title, v: ch.asset.version })
  if (ch.cutFrames) {
    const [a, b] = ch.cutFrames
    const fps = ch.fps ?? STUDIO_FPS
    const span = a === b ? `${(a / fps).toFixed(2)} s` : `${(a / fps).toFixed(2)}–${((b + 1) / fps).toFixed(2)} s`
    return `${ch.track === 'music' ? t('Music') + ' · ' : ''}${span} · ${(ch.seenIn ?? '').replace(/^the /, '')} · ${(ch.sceneParts ?? []).map(p => `${p.scene} v${p.version}`).join(', ')}`
  }
  return `${ch.object || (ch.box ? t('region') : t('frame'))} · ${(ch.t ?? 0).toFixed(2)} s · ${ch.scene ?? ''} v${ch.sceneVersion ?? ''} · ${t('Stage@@studio')}`
}

/** The change stays tied to what the person saw; say so when the work has moved on. */
function moved(v: StudioView, ch: Change): string | null {
  const parts = ch.sceneParts?.map(p => ({ scene: p.scene, version: p.version })) ?? (ch.scene ? [{ scene: ch.scene, version: ch.sceneVersion }] : [])
  const m = parts.filter(p => v.scenes[p.scene] && v.scenes[p.scene].version !== p.version)
  return m.length ? t('Seen on {then} · now {now}. The picture is what you saw.', { then: m.map(p => `${p.scene} v${p.version}`).join(', '), now: m.map(p => `v${v.scenes[p.scene].version}`).join(', ') }) : null
}

const ago = (ms: number) => {
  const s = Math.round((Date.now() - ms) / 1000)
  return s < 60 ? t('{n} s ago', { n: s }) : s < 3600 ? t('{n} min ago', { n: Math.round(s / 60) }) : t('{n} h ago', { n: Math.round(s / 3600) })
}

const FOLDED = 'conduit.studio.folded'

/** A side section that folds; what the person folded stays folded. Empty sections start folded. */
function Section({ id, title, count, empty, children }: { id: string; title: string; count?: number; empty?: boolean; children: ReactNode }) {
  const [folded, setFolded] = useState<boolean | null>(() => {
    const all = JSON.parse(localStorage.getItem(FOLDED) ?? '{}') as Record<string, boolean>
    return id in all ? all[id] : null
  })
  const shut = folded ?? !!empty
  const toggle = () => {
    const all = JSON.parse(localStorage.getItem(FOLDED) ?? '{}') as Record<string, boolean>
    all[id] = !shut
    localStorage.setItem(FOLDED, JSON.stringify(all))
    setFolded(!shut)
  }
  return (
    <section className={'fold' + (shut ? ' shut' : '')}>
      <h3>
        <button className="fold-head" aria-expanded={!shut} onClick={toggle}>
          <span className="caret" aria-hidden="true">
            ›
          </span>
          {title}
          {count ? <span className="count">{count}</span> : null}
        </button>
      </h3>
      {shut ? null : children}
    </section>
  )
}

export function Side({ v, to, onTo, onJump, onAgents }: { v: StudioView; to: string | undefined; onTo: (id: string) => void; onJump: (ch: Change) => void; onAgents: () => void }) {
  const act = (a: Parameters<ReturnType<typeof host>['act']>[1]) => void host().act(v.id, a)
  const open = v.changes.filter(c => c.status !== 'sent')
  const drafts = open.filter(c => c.kind === 'change')
  const kept = open.filter(c => c.kind === 'keep')
  const looks = open.filter(c => c.kind === 'look')
  const ready = drafts.filter(c => c.text.trim()).length
  const live = v.agents.filter(a => a.state !== 'gone')
  const gone = v.agents.filter(a => a.state === 'gone')
  const [error, setError] = useState('')

  const card = (ch: Change) => (
    <div className="card ch" key={ch.id}>
      <div className="row top">
        {ch.frame ? <img src={studioFileUrl(v, ch.frame) ?? ''} alt="" title={t('Go there')} onClick={() => onJump(ch)} /> : null}
        <div className="grow">
          <div className="row">
            <div className="kind">
              {(['change', 'keep', 'look'] as const).map(k => (
                <button key={k} className={`k-${k}${ch.kind === k ? ' on' : ''}`} onClick={() => act({ op: 'change-edit', id: ch.id, kind: k })}>
                  {kindWord(k)}
                </button>
              ))}
            </div>
            <span className="grow" />
            <button className="x" title={t('Remove')} onClick={() => act({ op: 'change-remove', id: ch.id })}>
              ×
            </button>
          </div>
          <div className="dim where">{where(ch)}</div>
        </div>
      </div>
      <textarea
        defaultValue={ch.text}
        placeholder={ch.kind === 'change' ? t('What should change?') : ch.kind === 'keep' ? t('Why keep it (optional)') : t('A note to yourself (not sent)')}
        onBlur={e => e.target.value !== ch.text && act({ op: 'change-edit', id: ch.id, text: e.target.value })}
      />
      {moved(v, ch) ? <div className="stale">{moved(v, ch)}</div> : null}
    </div>
  )

  const agentLine = (a: StudioView['agents'][number]) =>
    `${a.kind === 'claude-code' ? 'Claude Code' + (a.version ? ' ' + a.version : '') : a.kind === 'hermes' ? t('Hermes bot') : a.kind === 'codex' ? 'Codex' : t('MCP client')} · ${a.live ? t('changes reach it at once') : a.why}`
  const stateWord = (s: string) => (s === 'working' ? t('working') : s === 'waiting' ? t('has open changes') : s === 'idle' ? t('idle') : t('session ended'))

  return (
    <aside className="side">
      <div className="side-scroll">
        <div className="yours">
          <h3>
            {t('Your changes')}
            {ready ? <span className="count on">{ready}</span> : null}
          </h3>
          {open.length ? null : <div className="dim empty">{t('Nothing waiting. Hold a frame on the Stage, select a range on the Cut or the music, or use something on the shelf, and choose Add.')}</div>}
          {drafts.map(card)}
          {ready < drafts.length ? <div className="dim">{t('{n} still need a line on what to do.', { n: drafts.length - ready })}</div> : null}
          {kept.length ? <div className="dim group">{t('Pinned · agents keep these')}</div> : null}
          {kept.map(card)}
          {looks.length ? <div className="dim group">{t('Just looking · not sent')}</div> : null}
          {looks.map(card)}
        </div>
        {live.length || gone.length ? (
          <Section id="agents" title={t('Agents')} count={live.length}>
            {live.map(a => (
              <div className="agent" key={a.id}>
                <span className={`face ${a.state}`}>{Array.from(a.name)[0]?.toUpperCase()}</span>
                <div className="grow">
                  <div className="row">
                    <b className="grow">{a.name}</b>
                    <span className="dim">{stateWord(a.state)}</span>
                  </div>
                  {a.status ? <div>{a.status}</div> : null}
                  <div className="dim small">{agentLine(a)}</div>
                </div>
              </div>
            ))}
            {gone.length ? (
              <div className="ended">
                <span className="dim small">{t('Ended:')}</span>
                {gone.map(a => (
                  <span key={a.id} className="chip" title={a.name}>
                    <span className="name">{a.name}</span>
                    <button className="x" title={t('forget')} aria-label={`${t('forget')} ${a.name}`} onClick={() => act({ op: 'forget-agent', agent: a.id })}>
                      ×
                    </button>
                  </span>
                ))}
              </div>
            ) : null}
          </Section>
        ) : null}

        <Section id="sent" title={t('Sent')} count={v.notes.length} empty={!v.notes.length}>
          {v.notes.length ? (
            v.notes.slice(0, 30).map(n => (
              <div className="card note row top" key={n.id}>
                {n.frame ? <img src={studioFileUrl(v, n.frame) ?? ''} alt="" /> : null}
                <div className="grow">
                  <div className="row">
                    <b>{n.id}</b>
                    <span className="dim grow">
                      {n.scene ?? ''} {n.t != null ? `${n.t.toFixed(2)} s` : ''}
                      {n.batch ? ` · ${n.batch}` : ''}
                    </span>
                    <span className={`st ${n.status}`}>{n.status === 'done' ? t('done') : n.status === 'opened' ? t('agent is on it') : t('sent')}</span>
                  </div>
                  <div>{n.text}</div>
                  {n.reply ? (
                    <div className="reply">↳ {n.reply}</div>
                  ) : (
                    <div className="dim">
                      {n.delivery ?? ''}
                      {n.status !== 'done' && (!n.to || !live.some(a => a.id === n.to)) && live.length ? (
                        <select defaultValue="" onChange={e => act({ op: 'reassign', note: n.id, to: e.target.value })}>
                          <option value="" disabled>
                            {t('send to…')}
                          </option>
                          {live.map(a => (
                            <option key={a.id} value={a.id}>
                              {a.name}
                            </option>
                          ))}
                        </select>
                      ) : null}
                    </div>
                  )}
                </div>
              </div>
            ))
          ) : (
            <div className="dim empty">{t('Nothing sent yet.')}</div>
          )}
        </Section>

        <Section id="shelf" title={t('Shelf')} count={v.shelf.length} empty={!v.shelf.length}>
          {v.shelf.length ? (
            v.shelf.map(e => (
              <div className="card shelf row" key={e.id}>
                {PICTURE.test(e.kind) ? <img src={studioFileUrl(v, e.file) ?? ''} alt="" /> : e.kind === 'mp4' ? <video src={studioFileUrl(v, e.file) ?? ''} muted /> : <span className="chip">{e.kind}</span>}
                <div className="grow">
                  <b>{e.title}</b> <span className="dim">v{e.version}</span>
                  <div className="dim">
                    {e.by} · {ago(e.created)}
                    {e.note ? ` · ${e.note}` : ''}
                  </div>
                </div>
                <div className="col">
                  {e.approved ? (
                    <span className="st done">{t('approved')}</span>
                  ) : (
                    <button onClick={() => act({ op: 'approve-asset', id: e.id })}>{t('Approve')}</button>
                  )}
                  <button title={t('Add a change that uses this')} onClick={() => act({ op: 'change', where: 'shelf', asset: e.id, text: AUDIO.test(e.kind) ? t('Use this as the music instead') : t('Use this') })}>
                    {t('Use it…')}
                  </button>
                </div>
              </div>
            ))
          ) : (
            <div className="dim empty">{t('Nothing published yet.')}</div>
          )}
        </Section>

        <Section id="activity" title={t('Activity')} empty={!v.log.length}>
          {v.log.length ? (
            <ol className="log">
              {v.log.slice(0, 30).map((l, i) => (
                <li key={`${l.t}-${i}`}>
                  <time>{new Date(l.t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</time>
                  <span>{l.m}</span>
                </li>
              ))}
            </ol>
          ) : (
            <div className="dim empty">{t('No activity yet.')}</div>
          )}
        </Section>
      </div>
      {drafts.length ? (
        <div className="send">
          {error ? <div className="stale">{error}</div> : null}
          <div className="row">
            {live.length > 1 ? (
              <select value={to ?? ''} title={t('Who gets them')} onChange={e => onTo(e.target.value)}>
                {live.map(a => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            ) : live.length ? (
              <span className="chip">{t('to {name}', { name: live[0].name })}</span>
            ) : (
              <button onClick={onAgents}>{t('Bring in an agent')}</button>
            )}
            <button
              className="on grow"
              disabled={!ready || !to}
              onClick={async () => {
                const r = await host().act(v.id, { op: 'submit', ids: null, to: to ?? null })
                setError(r.error ?? '')
              }}
            >
              {ready === 1 ? t('Send 1 change') : t('Send {n} changes together', { n: ready })}
            </button>
          </div>
        </div>
      ) : null}
    </aside>
  )
}
