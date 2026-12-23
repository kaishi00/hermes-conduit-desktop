/**
 * The Plan's shot list: the film shot by shot as the agents planned it (the Board's beats), each with how it's shot,
 * how long it runs, the prompts it's made from and where it stands. A shot opens with its words, the pictures it
 * follows, its shots in the film and its prompts, to copy, rewrite, drop a file on, or ask an agent for. Without
 * beats, the Working Cut's shots stand in, one row each. For you to generate gathers every prompt waiting on the person.
 */
import { useMemo, useState } from 'react'
import type { Beat, ChangeKind, Need, ShelfItem, StudioView } from '@shared/studio'
import { STUDIO_FPS, slotVersion, studioFileUrl } from '@shared/studio'
import { t } from '@shared/i18n'
import { MAX_SHOT_STILLS, shotListJSON, type ShotListFormat } from '@shared/shotList'
import { host } from './api'
import { Filmstrip } from './Filmstrip'
import { Ic } from './icons'
import { KindSwitch } from './KindSwitch'
import { NeedCard, PromptBox } from './prompts'
import { ShotBadge } from './Timeline'
import { boardRows, type BoardRow } from './layout'

const PICTURE = /\.(png|jpe?g|webp|gif)$/i

/** Where a shot stands, from its beat, its shots in the Working Cut and what it waits on. */
export type ShotState = 'rendering' | 'approved' | 'changed' | 'made' | 'waiting' | 'off' | 'planned'

/** A row of the shot list: a beat (or, without beats, a shot of the film) with what it's made of. */
export interface ShotRow {
  key: string
  beat: Beat | null
  /** indexes of its shots in the Working Cut */
  shots: number[]
  /** what agents asked the person to make for it, open first */
  needs: Need[]
  /** the newest version of each shelf slot it follows or was given for it */
  made: ShelfItem[]
  state: ShotState
  /** seconds it runs in the Working Cut, when it's in it */
  runs?: number
}

/** The shot list's rows, worked out from the view. */
export function shotRows(v: Pick<StudioView, 'board' | 'cuts' | 'scenes' | 'needs' | 'shelf' | 'rendering'>): ShotRow[] {
  const c = v.cuts.working
  const items = c?.items ?? []
  const fps = c?.fps ?? STUDIO_FPS
  // without beats, each shot of the film is a row of its own
  return boardRows(v.board, c, 1).map((r: BoardRow, k): ShotRow => {
    const needs = r.beat ? v.needs.filter(n => n.beat === r.beat!.id && !n.dropped).sort((a, b) => +!!a.filled - +!!b.filled) : []
    const slots = new Set([...(r.beat?.refs ?? []), ...needs.filter(n => n.filled).map(n => n.slot)])
    const made = [...slots].flatMap(s => slotVersion(v.shelf.filter(x => x.slot === s)) ?? [])
    const scenes = r.shots.map(i => items[i])
    const state: ShotState =
      scenes.some(it => v.rendering?.id === it.id) ? 'rendering'
      : scenes.length && scenes.every(it => v.scenes[it.id]?.approved === it.hash) ? 'approved'
      : scenes.some(it => !!v.scenes[it.id]?.approved && v.scenes[it.id]?.approved !== it.hash) ? 'changed'
      : scenes.length ? 'made'
      : needs.some(n => !n.filled) ? 'waiting'
      : r.beat?.scene ? 'off'
      : 'planned'
    const frames = scenes.reduce((n, it) => n + it.out - it.in, 0)
    return { key: r.beat?.id ?? `#${r.shots[0] ?? k}`, beat: r.beat, shots: r.shots, needs, made, state, ...(scenes.length ? { runs: frames / fps } : {}) }
  })
}

const stateWord = (s: ShotState) =>
  s === 'rendering' ? t('Rendering')
  : s === 'approved' ? t('Approved')
  : s === 'changed' ? t('Changed since approved')
  : s === 'made' ? t('Made@@studio shot')
  : s === 'waiting' ? t('Waiting on you')
  : s === 'off' ? t('Not in the film yet')
  : t('Planned@@studio shot')

const secondsWord = (s: number) => t('{s} s', { s: Math.round(s * 10) / 10 })

/** How long a shot runs, as made; as planned when it isn't made yet, or when the two differ. */
function lengthWord(r: ShotRow): string {
  const planned = r.beat?.seconds
  if (r.runs === undefined) return planned ? secondsWord(planned) : ''
  if (planned && Math.abs(planned - r.runs) >= 0.1) return t('{made} (planned {planned})', { made: secondsWord(r.runs), planned: secondsWord(planned) })
  return secondsWord(r.runs)
}

/** The kinds of picture and sound a shot's prompts are for: Still, clip. */
function promptKinds(r: ShotRow): string {
  const kinds = new Set<string>()
  for (const n of r.needs) kinds.add(n.kind)
  for (const e of r.made) if (e.prompt) kinds.add(PICTURE.test(e.file) ? 'image' : /\.(mp3|wav|m4a|aac|ogg|flac)$/i.test(e.file) ? 'audio' : 'video')
  const word = (k: string) => (k === 'video' ? t('clip@@studio prompt kind') : k === 'audio' ? t('sound@@studio prompt kind') : t('still@@studio prompt kind'))
  const all = [...kinds].map(word).join(', ')
  return all ? all.charAt(0).toUpperCase() + all.slice(1) : ''
}

/** The row's name: its beat's title, or which shot of the film it is. */
const rowTitle = (r: ShotRow) => r.beat?.title ?? (r.shots.length > 1 ? t('Shots {a} to {b}', { a: r.shots[0] + 1, b: r.shots[r.shots.length - 1] + 1 }) : t('Shot {n}', { n: (r.shots[0] ?? 0) + 1 }))

/**
 * The row's number: which shots of the film it is, as the Stage and the Cut call them (Shot 3), so no two rows share
 * one; a shot only planned, not in the film yet, has none.
 */
export const rowNumber = (r: Pick<ShotRow, 'shots'>): string =>
  !r.shots.length ? '' : r.shots.length === 1 ? String(r.shots[0] + 1) : `${r.shots[0] + 1}–${r.shots[r.shots.length - 1] + 1}`

/** A small picture of the shot: its first frame in the film, else a picture it follows or was given. */
function RowPicture({ v, r, w, h }: { v: StudioView; r: ShotRow; w: number; h: number }) {
  const it = r.shots.length ? v.cuts.working?.items[r.shots[0]] : undefined
  if (it) return <Filmstrip v={v} item={it} width={w} height={h} />
  const pic = r.made.find(e => PICTURE.test(e.file))
  if (pic) return <img className="sl-pic" src={studioFileUrl(v, pic.file) ?? ''} alt="" />
  return <span className={'sl-pic empty' + (r.state === 'waiting' ? ' needed' : '')}>{r.state === 'waiting' ? t('needed@@studio picture') : ''}</span>
}

/** The Working Cut can change while a native picker is open. Keep feedback with that film and Cut. */
function SaveShots({ v }: { v: StudioView }) {
  const cut = v.cuts.working
  const local = !v.home && !!cut?.file && !v.problem
  const label = 'HTML + ' + t('Frames')
  const [format, setFormat] = useState<ShotListFormat>('json')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<{ text: string; failed?: boolean } | null>(null)
  const unavailable = format === 'frames' && (!local || cut.items.length > MAX_SHOT_STILLS)
  const save = async () => {
    if (busy || unavailable) return
    const expected = shotListJSON(v)
    if (!expected) return setNotice({ text: t('Show the Cut you want to export first.'), failed: true })
    setBusy(true)
    setNotice(null)
    try {
      const result = await host().act(v.id, { op: 'save-shot-list', format, folder: v.folder, host: v.home?.host ?? null, expected })
      const saved = (result.ok as { saved?: string } | null)?.saved
      if (result.error) setNotice({ text: result.error, failed: true })
      else if (saved) setNotice({ text: t('Saved {file}', { file: saved }) })
    } catch {
      setNotice({ text: t("Couldn't save the file. Try again."), failed: true })
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <select aria-label={t('Format')} value={format} disabled={busy} onChange={e => {
        setFormat(e.target.value === 'frames' ? 'frames' : e.target.value === 'html' ? 'html' : 'json')
        setNotice(null)
      }}>
        <option value="json">JSON</option>
        <option value="html">HTML</option>
        {!v.home && <option value="frames" disabled={!local || cut.items.length > MAX_SHOT_STILLS}>
          {label} · ≤{MAX_SHOT_STILLS} {t('Shots')}
        </option>}
      </select>
      <button disabled={busy || unavailable} onClick={() => void save()}>{t('Save')} · {t('Working Cut')} · {format === 'frames' ? label : format.toUpperCase()}</button>
      {notice ? <span role={notice.failed ? 'alert' : 'status'} className="small" style={{ overflowWrap: 'anywhere' }}>{notice.text}</span> : null}
    </>
  )
}

export function ShotList({ v, onOpen }: { v: StudioView; onOpen: (key: string) => void }) {
  const rows = useMemo(() => shotRows(v), [v])
  const count = (s: ShotState) => rows.filter(r => r.state === s).length
  const tally = [
    [count('approved'), t('{n} approved', { n: count('approved') })],
    [count('made') + count('changed') + count('rendering'), t('{n} made', { n: count('made') + count('changed') + count('rendering') })],
    [count('waiting'), t('{n} waiting on you', { n: count('waiting') })],
    [count('planned') + count('off'), t('{n} planned', { n: count('planned') + count('off') })]
  ] as const
  return (
    <section className="shots studio-view">
      <div className="sl-head">
        <h2>{t('Shot list')}</h2>
        {v.idea ? <span className="dim">{v.idea}</span> : null}
        <span className="grow" />
        <span className="dim">{tally.filter(([n]) => n > 0).map(([, w]) => w).join(' · ')}</span>
        {v.cuts.working?.key && v.cuts.working.items.length ? (
          <SaveShots key={JSON.stringify([v.id, v.folder, v.home?.host, v.cuts.working.key])} v={v} />
        ) : null}
      </div>
      {!v.board.length ? <p className="dim">{rows.length ? t('No shots planned yet, so the film’s own shots stand in. Ask an agent to lay out the shot list (studio_board) when you want to plan before making.') : t('No shots yet. Ask an agent to lay out the shot list, each shot with how it’s shot, how long it runs and the prompts it’s made from.')}</p> : null}
      {rows.length ? (
        <div className="sl-table-wrap">
          <table className="sl-table">
            <thead>
              <tr>
                <th className="sl-n">#</th>
                <th className="sl-p">{t('Picture')}</th>
                <th>{t('Shot@@studio')}</th>
                <th className="sl-cam">{t('Camera@@studio shot')}</th>
                <th className="sl-len">{t('Length@@studio shot')}</th>
                <th className="sl-pr">{t('Prompts')}</th>
                <th className="sl-st">{t('Where it stands')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.key} className={r.state === 'waiting' ? 'waiting' : undefined} tabIndex={0} onClick={() => onOpen(r.key)} onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onOpen(r.key))}>
                  <td className="sl-n dim">{rowNumber(r)}</td>
                  <td className="sl-p">
                    <RowPicture v={v} r={r} w={76} h={43} />
                  </td>
                  <td>
                    <b>{rowTitle(r)}</b>
                    {r.beat?.what ? <div className="dim sl-what">{r.beat.what}</div> : null}
                  </td>
                  <td className="sl-cam">{r.beat?.camera ?? ''}</td>
                  <td className="sl-len">{lengthWord(r)}</td>
                  <td className="sl-pr">{promptKinds(r)}</td>
                  <td className="sl-st">
                    <span className={`sl-state ${r.state}`}>{stateWord(r.state)}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  )
}

/** One shot of the list, opened: what it is, how it's shot, what it follows, its shots in the film and its prompts. */
export function ShotDetail({ v, shot, to, onBack, onShot, onScene }: { v: StudioView; shot: string; to?: string; onBack: () => void; onShot: (key: string) => void; onScene: (scene: string) => void }) {
  const rows = useMemo(() => shotRows(v), [v])
  const at = rows.findIndex(r => r.key === shot)
  const r = rows[at]
  const [kind, setKind] = useState<ChangeKind>('change')
  const [text, setText] = useState('')
  const [hint, setHint] = useState('')
  const agent = v.agents.find(a => a.id === to && a.state !== 'gone')
  if (!r)
    return (
      <section className="shot-detail studio-view">
        <button className="link" onClick={onBack}>
          {t('‹ Shot list')}
        </button>
        <p className="dim">{t('That shot is no longer on the shot list.')}</p>
      </section>
    )
  const items = v.cuts.working?.items ?? []
  const open = r.needs.filter(n => !n.filled)
  const given = r.needs.filter(n => n.filled)
  const prompted = r.made.filter(e => e.prompt && !given.some(n => n.slot === e.slot))
  const beat = r.beat
  const send = async (words: string, k: ChangeKind, now: boolean) => {
    if (!beat) return
    if (k === 'change' && !words.trim()) return setHint(t('Write what should change'))
    if (now && !to) return setHint(t('No agent to send it to yet'))
    const res = await host().act(v.id, { op: 'change', where: 'board', beat: beat.id, kind: k, text: words, now, to })
    if (res.error) return setHint(res.error)
    setText('')
    setHint(now ? t('Sent.') : t('In Your changes, to send with the rest.'))
  }
  const facts = [beat?.camera ? [t('Camera@@studio shot'), beat.camera] : null, lengthWord(r) ? [t('Length@@studio shot'), lengthWord(r)] : null, [t('Where it stands'), stateWord(r.state)]].filter(Boolean) as [string, string][]

  return (
    <section className="shot-detail studio-view">
      <div className="sd-top">
        <button className="link" onClick={onBack}>
          {t('‹ Shot list')}
        </button>
        <span className="grow" />
        <button className="ghost" disabled={at <= 0} onClick={() => rows[at - 1] && onOpenRow(rows[at - 1].key)}>
          {t('Previous shot')}
        </button>
        <button className="ghost" disabled={at >= rows.length - 1} onClick={() => rows[at + 1] && onOpenRow(rows[at + 1].key)}>
          {t('Next shot')}
        </button>
      </div>
      <h2>{rowTitle(r)}</h2>
      {beat?.what ? <p className="sd-what">{beat.what}</p> : null}
      <dl className="sd-facts">
        {facts.map(([k, w]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{w}</dd>
          </div>
        ))}
      </dl>
      {r.shots.length ? (
        <div className="sd-block">
          <span className="b-cap">{t('In the film')}</span>
          <div className="sd-shots">
            {r.shots.map(i => {
              const it = items[i]
              const s = v.scenes[it.id]
              return (
                <button key={`${it.id}-${i}`} className="b-shot" title={t('Open shot {n} on the Stage', { n: i + 1 })} onClick={() => onScene(it.id)}>
                  <Filmstrip v={v} item={it} width={176} height={99} />
                  <span className="b-n">{i + 1}</span>
                  <ShotBadge w={176} rendering={v.rendering?.id === it.id ? (v.rendering?.progress ?? 0) : null} broken={s && s.hash !== it.hash && s.error ? s.version : null} approved={s?.approved === it.hash} newer={!!s?.approved && s.approved !== it.hash} kept={false} version={it.version} />
                </button>
              )
            })}
          </div>
        </div>
      ) : null}
      {beat?.refs?.length ? (
        <div className="sd-block">
          <span className="b-cap">{t('Follows')}</span>
          <div className="sd-refs">
            {beat.refs.map(slot => {
              const e = slotVersion(v.shelf.filter(x => x.slot === slot))
              const url = e && PICTURE.test(e.file) ? studioFileUrl(v, e.file) : null
              return (
                <span key={slot} className="sd-ref" title={e?.note || slot}>
                  {url ? <img src={url} alt="" /> : <Ic n="shelf" s={16} />}
                  <span className="small">{slot}</span>
                </span>
              )
            })}
          </div>
        </div>
      ) : null}
      <div className="sd-block">
        <span className="b-cap">{t('Prompts')}</span>
        {open.length ? (
          <div className="needs" role="list" aria-label={t('For you to generate')}>
            {open.map(n => (
              <NeedCard key={n.id} v={v} n={n} />
            ))}
          </div>
        ) : null}
        {given.map(n => {
          const e = v.shelf.find(x => x.id === n.filled)
          const url = e && PICTURE.test(e.file) ? studioFileUrl(v, e.file) : null
          return (
            <div key={n.id} className="sd-given">
              {/* what the person gave for it, beside the prompt it answers */}
              {url ? (
                <span className="sd-ref" title={e?.note || n.slot}>
                  <img src={url} alt="" />
                  <span className="small">{n.slot}</span>
                </span>
              ) : null}
              <PromptBox prompt={e?.prompt ?? n.prompt} tool={e?.tool ?? n.tool} label={t('{slot}: you gave it', { slot: n.slot })} />
            </div>
          )
        })}
        {prompted.map(e => (
          <PromptBox key={e.id} prompt={e.prompt!} tool={e.tool} label={t('{slot}, v{n}: made from', { slot: e.slot, n: e.version })} />
        ))}
        {!open.length && !given.length && !prompted.length ? <p className="dim">{t('No prompts for this shot yet.')}</p> : null}
        {beat && !open.length ? (
          <button className="ghost" disabled={!agent} title={agent ? undefined : t('No agent to send it to yet')} onClick={() => void send(t('Write the prompts this shot needs, so I can generate them'), 'change', true)}>
            {agent ? t('Ask {name} for prompts', { name: agent.name }) : t('Ask for prompts')}
          </button>
        ) : null}
      </div>
      {beat ? (
        <div className="compose">
          <KindSwitch kind={kind} onKind={setKind} />
          <span className="what">{hint || t('What should change in this shot?')}</span>
          <input
            value={text}
            placeholder={t('What should change in this shot? Enter adds it to your changes')}
            onChange={e => (setText(e.target.value), setHint(''))}
            onKeyDown={e => {
              if (e.key === 'Enter') void send(text, kind, e.ctrlKey || e.metaKey)
            }}
          />
          <button className="on" onClick={() => void send(text, kind, false)}>
            {t('Add')}
          </button>
          <button title={t('Ctrl+Enter: the agent gets it right away')} onClick={() => void send(text, kind, true)}>
            {t('Send now')}
          </button>
        </div>
      ) : null}
    </section>
  )

  function onOpenRow(key: string) {
    setText('')
    setHint('')
    onShot(key)
  }
}

/** Every prompt waiting on the person, by shot; what's given or not needed folded under them. */
export function ForYou({ v, onShot }: { v: StudioView; onShot: (key: string) => void }) {
  const [folded, setFolded] = useState(true)
  const rows = useMemo(() => shotRows(v), [v])
  const { open, done, groups } = useMemo(() => {
    const open = v.needs.filter(n => !n.filled && !n.dropped)
    const done = v.needs.filter(n => n.filled || n.dropped)
    const order = new Map(v.board.map((b, k) => [b.id, k]))
    const by = new Map<string, Need[]>()
    for (const n of open) {
      const key = n.beat && order.has(n.beat) ? n.beat : ''
      by.set(key, [...(by.get(key) ?? []), n])
    }
    const groups = [...by.entries()].sort(([a], [b]) => (a ? (order.get(a) ?? 0) : Infinity) - (b ? (order.get(b) ?? 0) : Infinity))
    return { open, done, groups }
  }, [v.needs, v.board])
  return (
    <section className="for-you studio-view">
      <div className="sl-head">
        <h2>{t('For you to generate')}</h2>
        <span className="dim">{t('Prompts the agents wrote for pictures, clips and sounds they can’t make. Copy one, make it where you like, then drop the file on its card.')}</span>
      </div>
      {!open.length ? <p className="dim">{t('Nothing waiting on you.')}</p> : null}
      {groups.map(([beat, needs]) => {
        const b = v.board.find(x => x.id === beat)
        // the film's shots it is, as the shot list numbers it; a shot only planned goes by its name
        const n = beat ? rowNumber(rows.find(r => r.key === beat) ?? { shots: [] }) : ''
        return (
          <div key={beat || 'none'} className="fy-group">
            <div className="fy-cap">
              <b>{b ? (n ? t('Shot {n} · {title}', { n, title: b.title }) : b.title) : t('Not tied to a shot')}</b>
              {b ? (
                <button className="link small" onClick={() => onShot(beat)}>
                  {t('Open the shot')}
                </button>
              ) : null}
            </div>
            <div className="needs" role="list" aria-label={b?.title ?? t('Not tied to a shot')}>
              {needs.map(x => (
                <NeedCard key={x.id} v={v} n={x} />
              ))}
            </div>
          </div>
        )
      })}
      {done.length ? (
        <div className="fy-done">
          <button className="link small" aria-expanded={!folded} onClick={() => setFolded(!folded)}>
            {t('Given or not needed ({n})', { n: done.length })}
          </button>
          {!folded
            ? done.map(x => (
                <div key={x.id} className="fy-old">
                  <b>{x.slot}</b>
                  <span className="dim small">{x.filled ? t('you gave it') : t('not needed')}</span>
                </div>
              ))
            : null}
        </div>
      ) : null}
    </section>
  )
}
