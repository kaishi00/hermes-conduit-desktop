import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { t } from '@shared/i18n'
import { wallpaperUrl } from '@shared/backgroundRules'
import { isHex } from '../state/appearance'
import {
  BACKGROUND_KEY,
  BACKGROUND_KINDS,
  BLUR_MAX,
  DIM_MAX,
  DIM_MIN,
  applyAnyway,
  applySaferShade,
  backgroundReadability,
  canvasValue,
  readBackground,
  saferPick,
  saveBackground,
  setGradient,
  setKind,
  setPicture,
  setSolid,
  swapGradient,
  type Background,
  type BackgroundKind
} from '../state/background'
import { GRADIENT_PRESETS, INK, SAFE_SHADES, dimToRead, pictureGround, showRatio, type Level, type Mode } from '../state/backgroundContrast'

const kindTitle = (kind: BackgroundKind) => (kind === 'glow' ? t('Glow') : kind === 'picture' ? t('Image') : kind === 'solid' ? t('Solid') : t('Gradient'))
const modeTitle = (mode: Mode) => (mode === 'dark' ? t('Dark mode') : t('Light mode'))
const presetTitle = (id: (typeof GRADIENT_PRESETS)[number]['id']) =>
  id === 'dusk' ? t('Dusk') : id === 'deepSea' ? t('Deep sea') : id === 'forest' ? t('Forest') : id === 'plum' ? t('Plum') : t('Slate')

const rgba = ([r, g, b, a]: readonly number[]) => `rgba(${Math.round(r! * 255)}, ${Math.round(g! * 255)}, ${Math.round(b! * 255)}, ${a})`

/** The picture's reason for turning a file away, in words. */
const refusalText = (reason: 'type' | 'size' | 'decode' | 'write') =>
  reason === 'type' ? t('That file isn’t a PNG or JPEG picture.') : reason === 'size' ? t('That picture is over 20 MB.') : t('Conduit couldn’t use that picture.')

/** A hex field that lets you type: it commits once what's typed is a color, and shows the pick again when you leave it. */
function HexField({ label, value, onChange }: { label: string; value: string; onChange: (hex: string) => void }) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  return (
    <input
      className="bg-hex"
      type="text"
      spellCheck={false}
      maxLength={7}
      aria-label={t('Hex code for {name}', { name: label })}
      value={draft}
      onChange={e => {
        const typed = e.target.value.trim()
        setDraft(typed)
        const full = typed.startsWith('#') ? typed : `#${typed}`
        if (isHex(full)) onChange(full)
      }}
      onBlur={() => setDraft(value)}
    />
  )
}

/** A swatch, its hex and the system's color picker behind "Pick…". */
function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (hex: string) => void }) {
  return (
    <div className="bg-color">
      <span className="bg-swatch" style={{ background: value }} aria-hidden="true" />
      <HexField label={label} value={value} onChange={onChange} />
      <label className="ask-btn bg-pick">
        {t('Pick…')}
        <input type="color" aria-label={label} value={value.toLowerCase()} onChange={e => onChange(e.target.value)} />
      </label>
    </div>
  )
}

function Slider({ label, value, min, max, unit, onChange }: { label: string; value: number; min: number; max: number; unit: string; onChange: (value: number) => void }) {
  return (
    <label className="bg-slider">
      <span className="bg-slider-name">{label}</span>
      <input type="range" min={min} max={max} step={1} value={value} onChange={e => onChange(Number(e.target.value))} />
      <span className="bg-slider-value">
        {value}
        {unit}
      </span>
    </label>
  )
}

function ModeChoice({ mode, onChange }: { mode: Mode; onChange: (mode: Mode) => void }) {
  return (
    <div className="bg-row">
      <span className="bg-row-label">{t('Colors for')}</span>
      <div className="segmented" role="group" aria-label={t('Colors for')}>
        {(['dark', 'light'] as const).map(choice => (
          <button key={choice} aria-pressed={mode === choice} onClick={() => onChange(choice)}>
            {modeTitle(choice)}
          </button>
        ))}
      </div>
    </div>
  )
}

/** The window in miniature, on the background as it'd be drawn. */
function Preview({ background, mode }: { background: Background; mode: Mode }) {
  const { kind, picture } = background
  const canvas = canvasValue(background, mode)
  const style: CSSProperties = canvas ? { background: canvas } : {}
  const text = rgba(INK[mode].text)
  const secondary = rgba(INK[mode].secondary)
  return (
    <div className="bg-preview" style={style} aria-hidden="true">
      {kind === 'picture' && picture.v > 0 ? (
        <>
          <div className="bg-preview-picture" style={{ backgroundImage: `url("${wallpaperUrl(picture.v)}")`, filter: `blur(${Math.round(picture.blur / 4)}px)` }} />
          <div className="bg-preview-dim" style={{ opacity: picture.dim / 100 }} />
        </>
      ) : null}
      <div className="bg-preview-body">
        <span className="bg-preview-title" style={{ color: text }}>
          {t('Appearance')}
        </span>
        <span className="bg-preview-sub" style={{ color: secondary }}>
          {t('On this computer')}
        </span>
        <span className="bg-preview-card" />
        <span className="bg-preview-card" />
      </div>
    </div>
  )
}

const MARK: Record<Level, string> = { ok: '✓', amber: '!', red: '✕' }

/**
 * Settings > Appearance > Background (desktop#1053), kept on this computer
 * (state/background.ts): the profile's glow as before, a picture, a solid or
 * a gradient, with a live readability check of the text on it
 * (state/backgroundContrast.ts).
 */
export function BackgroundSetting({ dark }: { dark: boolean }) {
  const [background, setBackground] = useState<Background>(readBackground)
  const [editing, setEditing] = useState<Mode>(dark ? 'dark' : 'light')
  const [refused, setRefused] = useState<'type' | 'size' | 'decode' | 'write' | null>(null)
  // The website demo has no file dialog to pick a picture with.
  const canPick = 'pickBackground' in window.conduit
  const kinds = BACKGROUND_KINDS.filter(kind => kind !== 'picture' || canPick)

  useEffect(() => {
    const follow = (e: StorageEvent) => {
      if (e.key === null || e.key === BACKGROUND_KEY) setBackground(readBackground())
    }
    window.addEventListener('storage', follow)
    return () => window.removeEventListener('storage', follow)
  }, [])

  const update = (next: Background) => {
    setBackground(next)
    saveBackground(next)
  }

  const { kind } = background
  const windowMode: Mode = dark ? 'dark' : 'light'
  // A solid or a gradient is checked in the mode being edited; a picture in the mode the window is in.
  const mode: Mode = kind === 'picture' ? windowMode : editing
  const read = backgroundReadability(background, mode)
  const picturePick = background.picture

  const choosePicture = async () => {
    const picked = await window.conduit.pickBackground()
    if (picked.ok) {
      setRefused(null)
      // The choice may have changed in another window while the dialog was open, so it's read again rather than taken from before.
      update(setKind(setPicture(readBackground(), { v: picked.version, name: picked.name, width: picked.width, height: picked.height, bright: picked.bright as `#${string}`, dark: picked.dark as `#${string}` }), 'picture'))
    } else if (picked.reason !== 'cancelled') setRefused(picked.reason)
  }
  const removePicture = async () => {
    setRefused(null)
    await window.conduit.removeBackground()
    update(setPicture(readBackground(), { v: 0, name: '', width: 0, height: 0, bright: '#808080', dark: '#808080' }))
  }

  const solid = background.solid[mode]
  const gradient = background.gradient[mode]
  const accepted = kind === 'solid' ? solid.acceptedLowContrast : kind === 'gradient' ? gradient.acceptedLowContrast : false

  let controls: ReactNode = null
  if (kind === 'glow') {
    controls = (
      <div className="bg-controls">
        <strong className="bg-subhead">{t('Today’s look')}</strong>
        <span className="bg-glow-line">
          <span className="bg-glow-dot" aria-hidden="true" />
          {t('Glow in the profile’s color')}
        </span>
        <p className="meta">{t('The soft light behind the window follows the profile you’re in. Change a profile’s color in Edit Bot › Background glow.')}</p>
      </div>
    )
  } else if (kind === 'picture') {
    controls = (
      <div className="bg-controls">
        <div className="bg-file">
          <div className="bg-file-info">
            {picturePick.v > 0 ? (
              <span className="bg-file-name">
                {picturePick.name} · {picturePick.width} × {picturePick.height}
              </span>
            ) : (
              <span className="bg-file-name">{t('No picture chosen yet.')}</span>
            )}
            <span className="bg-file-actions">
              <button className="ask-btn" onClick={() => void choosePicture()}>
                {t('Choose Picture…')}
              </button>
              {picturePick.v > 0 ? (
                <button className="bg-text-button bg-remove" onClick={() => void removePicture()}>
                  {t('Remove')}
                </button>
              ) : null}
            </span>
          </div>
        </div>
        <Slider label={t('Dim')} value={picturePick.dim} min={DIM_MIN} max={DIM_MAX} unit="%" onChange={dim => update(setPicture(background, { dim }))} />
        <Slider label={t('Blur')} value={picturePick.blur} min={0} max={BLUR_MAX} unit=" px" onChange={blur => update(setPicture(background, { blur }))} />
        <p className="meta">{t('PNG or JPEG up to 20 MB, copied into Conduit’s own folder. Replaces the profile’s glow while set. Dim can’t go below 30%.')}</p>
        {refused ? <p className="meta warns">{refusalText(refused)}</p> : null}
      </div>
    )
  } else if (kind === 'solid') {
    controls = (
      <div className="bg-controls">
        <ModeChoice mode={editing} onChange={setEditing} />
        <span className="bg-row-label">{t('Color')}</span>
        <ColorField label={t('Color')} value={solid.color} onChange={color => update(setSolid(background, editing, color))} />
        <span className="bg-row-label">{t('Shades that read well in {mode}', { mode: modeTitle(editing) })}</span>
        <div className="bg-shades" role="group" aria-label={t('Shades that read well in {mode}', { mode: modeTitle(editing) })}>
          {SAFE_SHADES[editing].map(shade => (
            <button
              key={shade}
              className="bg-shade"
              style={{ background: shade }}
              aria-label={shade}
              title={shade}
              aria-pressed={solid.color === shade}
              onClick={() => update(setSolid(background, editing, shade))}
            />
          ))}
        </div>
      </div>
    )
  } else {
    controls = (
      <div className="bg-controls">
        <ModeChoice mode={editing} onChange={setEditing} />
        <div className="bg-row">
          <span className="bg-row-label bg-stop">{t('Start color')}</span>
          <ColorField label={t('Start color')} value={gradient.from} onChange={from => update(setGradient(background, editing, { from }))} />
        </div>
        <div className="bg-row">
          <span className="bg-row-label bg-stop">{t('End color')}</span>
          <ColorField label={t('End color')} value={gradient.to} onChange={to => update(setGradient(background, editing, { to }))} />
        </div>
        <div className="bg-row">
          <button className="bg-text-button" onClick={() => update(swapGradient(background, editing))}>
            {t('Swap')} <span aria-hidden="true">⇄</span>
          </button>
        </div>
        <Slider label={t('Angle')} value={gradient.angle} min={0} max={360} unit="°" onChange={angle => update(setGradient(background, editing, { angle }))} />
        <span className="bg-row-label">{t('Presets')}</span>
        <div className="bg-presets" role="group" aria-label={t('Presets')}>
          {GRADIENT_PRESETS.map(preset => {
            const [from, to] = preset[editing]
            return (
              <button
                key={preset.id}
                className="bg-preset"
                aria-pressed={gradient.from === from && gradient.to === to}
                onClick={() => update(setGradient(background, editing, { from: from as `#${string}`, to: to as `#${string}` }))}
              >
                <span className="bg-preset-swatch" style={{ background: `linear-gradient(135deg, ${from}, ${to})` }} aria-hidden="true" />
                {presetTitle(preset.id)}
              </button>
            )
          })}
        </div>
      </div>
    )
  }

  const safer = kind === 'solid' || kind === 'gradient' ? saferPick(background, mode) : null
  const saferDim = kind === 'picture' && read ? dimToRead(picturePick, mode, picturePick.dim, DIM_MAX) : null

  let check: ReactNode = null
  if (read) {
    const ratio = (value: number) => showRatio(value)
    const modeName = modeTitle(mode)
    const level = read.level
    const title = level === 'ok' ? t('Easy to read') : level === 'amber' ? t('Harder to read') : t('Too hard to read')
    const body =
      level === 'ok'
        ? t('Text and secondary text pass on this background in {mode} (4.5 : 1 or more).', { mode: modeName })
        : level === 'amber'
          ? read.weakest === 'secondary'
            ? t('Secondary text is {ratio} : 1 here in {mode}. Aim for 4.5 : 1 so captions stay easy on the eyes.', { ratio: ratio(read.secondary), mode: modeName })
            : t('Text is {ratio} : 1 here in {mode}. Aim for 4.5 : 1 so it stays easy on the eyes.', { ratio: ratio(read.text), mode: modeName })
          : read.weakest === 'secondary'
            ? t('Secondary text is only {ratio} : 1 in {mode}. Titles and captions on this background are hard to make out.', { ratio: ratio(read.secondary), mode: modeName })
            : t('Text is only {ratio} : 1 in {mode}. Titles and captions on this background are hard to make out.', { ratio: ratio(read.text), mode: modeName })
    const sample = canvasValue(background, mode)
    // A picture's samples sit on its worst area as dimmed, which is what the ratio is measured on; plain --backdrop would look readable when it isn't.
    const sampleStyle: CSSProperties = sample ? { background: sample } : { background: kind === 'picture' ? pictureGround(picturePick, picturePick.dim, mode) : 'var(--backdrop)' }
    check = (
      <div className={`bg-read ${level}`} role="group" aria-label={title}>
        <div className="bg-read-head">
          <span className="bg-read-mark" aria-hidden="true">
            {MARK[level]}
          </span>
          <strong>{title}</strong>
        </div>
        <p>{body}</p>
        {level === 'red' ? <p className="bg-read-caption">{t('Text may be hard or impossible to read.')}</p> : null}
        <div className="bg-read-samples">
          <span className="bg-sample" style={{ ...sampleStyle, color: rgba(INK[mode].text) }}>
            {t('Appearance')}
          </span>
          <span className="bg-sample" style={{ ...sampleStyle, color: rgba(INK[mode].secondary) }}>
            {t('On this computer')}
          </span>
          <span className="bg-ratio">
            {t('Text')} <b className={read.text >= 4.5 ? 'ok' : 'low'}>{ratio(read.text)} : 1</b> <span aria-hidden="true">{read.text >= 4.5 ? '✓' : '✕'}</span>
          </span>
          <span className="bg-ratio">
            {t('Secondary text')} <b className={read.secondary >= 4.5 ? 'ok' : 'low'}>{ratio(read.secondary)} : 1</b> <span aria-hidden="true">{read.secondary >= 4.5 ? '✓' : '✕'}</span>
          </span>
        </div>
        {level !== 'ok' && safer ? (
          <>
            <div className="bg-read-actions">
              <button className="ask-btn primary" onClick={() => update(applySaferShade(background, mode))}>
                {t('Use a safer shade')}
              </button>
              {!accepted ? (
                <button className="bg-text-button" onClick={() => update(applyAnyway(background, mode))}>
                  {t('Apply anyway')}
                </button>
              ) : null}
            </div>
            <div className="bg-safer">
              {t('Safer shade')}
              {safer.colors.map(color => (
                <span key={color} className="bg-safer-color">
                  <span className="bg-swatch" style={{ background: color }} aria-hidden="true" />
                  {color}
                </span>
              ))}
              <span className="bg-safer-ratio">→ {ratio(safer.read.worst)} : 1</span>
            </div>
            <p className="meta">{accepted ? t('Applied as you picked it.') : t('Shown in the preview only until you choose.')}</p>
          </>
        ) : null}
        {level !== 'ok' && saferDim !== null ? (
          <div className="bg-read-actions">
            <button className="ask-btn primary" onClick={() => update(setPicture(background, { dim: saferDim }))}>
              {t('Dim to {percent}%', { percent: saferDim })}
            </button>
          </div>
        ) : null}
      </div>
    )
  }

  return (
    <section className="pset-section bg-setting">
      <div className="bg-head">
        <div>
          <h2 data-setting="appearance.background">{t('Window background')}</h2>
          <p className="meta">{t('This computer only')}</p>
        </div>
        <div className="segmented" role="group" aria-label={t('Window background')}>
          {kinds.map(choice => (
            <button key={choice} aria-pressed={kind === choice} onClick={() => update(setKind(background, choice))}>
              {kindTitle(choice)}
            </button>
          ))}
        </div>
      </div>
      <div className="bg-body">
        {controls}
        <Preview background={background} mode={kind === 'solid' || kind === 'gradient' ? editing : windowMode} />
      </div>
      {check}
      <p className="meta">
        {kind === 'glow'
          ? t('Cards, the sidebar and the composer stay solid on every background, so you can always find your way back to this page.')
          : kind === 'picture'
            ? t('Cards, the sidebar and the composer stay solid; the background shows behind and between them.')
            : `${t('Cards, the sidebar and the composer stay solid; the background shows behind and between them.')} ${t('Light and Dark each keep their own pick.')}`}
      </p>
    </section>
  )
}
