import { useContext, useEffect, useState } from 'react'
import { t } from '@shared/i18n'
import { gateway } from '../gateway'
import { drawnImage, list, number, strings, text, type Card } from '../state/boards'
import { mapsDirections, mapsPlace, weatherCondition } from '../state/richCards'
import { PictureProfile } from './Picture'

/**
 * The card kinds the phone draws that this app drew as their Markdown until desktop issue 1397 (a chat asked for every
 * kind of card at once): charts, forecasts, comparisons, media, places and maps, and diffs. After the phone's
 * RichInfoCardViews, RichMediaCardViews, RichCardViews' places and RichDiffCardViews, in this app's card look. A map
 * is its places with a directions link, since a computer has no Apple Maps view to embed.
 */

const PALETTE = ['var(--accent)', '#f59e0b', '#10b981', '#ef4444']

const formatNumber = (value: number | undefined) => (value === undefined ? '' : value.toLocaleString(undefined, { maximumFractionDigits: 4 }))

export function ChartCard({ card }: { card: Card }) {
  const chart = (card.chart ?? {}) as Record<string, unknown>
  const labels = strings(chart.labels)
  const series = list(chart.series).map(line => ({ name: text(line.name), values: (Array.isArray(line.values) ? line.values : []).map(v => number(v) ?? 0) }))
  const unit = text(chart.unit)
  if (!labels.length || !series.length) return null
  if (chart.kind === 'pie') {
    const values = series[0]!.values
    const total = values.reduce((sum, value) => sum + Math.max(value, 0), 0) || 1
    return (
      <div className="shown-progress shown-pie">
        {labels.map((label, index) => {
          const part = Math.max(values[index] ?? 0, 0) / total
          return (
            <div key={index}>
              <div className="shown-progress-top">
                <span>{label}</span>
                <span className="meta">
                  {formatNumber(values[index])}
                  {unit ? ` ${unit}` : ''} · {Math.round(part * 100)}%
                </span>
              </div>
              <div className="shown-bar">
                <span style={{ width: `${part * 100}%`, background: PALETTE[index % PALETTE.length] }} />
              </div>
            </div>
          )
        })}
      </div>
    )
  }
  const width = 480
  const height = 180
  const pad = 24
  const all = series.flatMap(line => line.values)
  const top = Math.max(0, ...all)
  const bottom = Math.min(0, ...all)
  const span = top - bottom || 1
  const y = (value: number) => pad + (height - 2 * pad) * (1 - (value - bottom) / span)
  const step = (width - 2 * pad) / Math.max(labels.length, 1)
  const bars = chart.kind === 'bar'
  const x = (index: number) => pad + step * index + (bars ? 0 : step / 2)
  const every = Math.ceil(labels.length / 8)
  return (
    <div className="shown-chart">
      <svg role="img" aria-label={card.title || series.map(line => line.name).filter(Boolean).join(', ') || undefined} viewBox={`0 0 ${width} ${height}`}>
        <line className="shown-chart-axis" x1={pad} x2={width - pad} y1={y(0)} y2={y(0)} />
        <text className="shown-chart-label" x={0} y={pad}>
          {formatNumber(top)}
        </text>
        {series.map((line, at) => {
          const color = PALETTE[at % PALETTE.length]
          if (bars) {
            const barWidth = Math.max(2, (step * 0.8) / series.length)
            return line.values.map((value, index) => (
              <rect key={`${at}-${index}`} fill={color} rx={2} width={barWidth} height={Math.abs(y(value) - y(0))} x={x(index) + step * 0.1 + barWidth * at} y={Math.min(y(value), y(0))}>
                <title>{`${labels[index] ?? ''}: ${formatNumber(value)}`}</title>
              </rect>
            ))
          }
          const points = line.values.map((value, index) => `${x(index)},${y(value)}`).join(' ')
          return (
            <g key={at}>
              {chart.kind === 'area' ? <polygon fill={color} opacity={0.18} points={`${x(0)},${y(0)} ${points} ${x(line.values.length - 1)},${y(0)}`} /> : null}
              <polyline fill="none" stroke={color} strokeWidth={2} points={points} />
            </g>
          )
        })}
        {labels.map((label, index) =>
          index % every ? null : (
            <text key={`l${index}`} className="shown-chart-label" textAnchor="middle" x={x(index) + (bars ? step / 2 : 0)} y={height - 6}>
              {label}
            </text>
          )
        )}
      </svg>
      {series.length > 1 || unit ? (
        <div className="shown-chart-legend meta">
          {series.map((line, index) => (
            <span key={index}>
              <span className="shown-chart-dot" style={{ background: PALETTE[index % PALETTE.length] }} />
              {line.name || t('Value')}
            </span>
          ))}
          {unit ? <span>{unit}</span> : null}
        </div>
      ) : null}
    </div>
  )
}

export function WeatherCard({ card }: { card: Card }) {
  const weather = (card.weather ?? {}) as Record<string, unknown>
  const degree = `°${text(weather.unit)}`
  const now = weather.now && typeof weather.now === 'object' ? (weather.now as Record<string, unknown>) : null
  const precip = (entry: Record<string, unknown>) => (number(entry.precip) ? ` · ${number(entry.precip)}%` : '')
  return (
    <div className="shown-weather">
      {now ? (
        <div className="shown-weather-now">
          <strong>
            {formatNumber(number(now.temp))}
            {degree}
          </strong>
          <span>
            {weather.place ? <span className="meta">{text(weather.place)}</span> : null}
            <span>{weatherCondition(text(now.condition))}</span>
            {now.text ? <span className="meta">{text(now.text)}</span> : null}
          </span>
        </div>
      ) : weather.place ? (
        <strong>{text(weather.place)}</strong>
      ) : null}
      {list(weather.hours).length ? (
        <div className="shown-weather-hours">
          {list(weather.hours).map((hour, index) => (
            <div key={index}>
              <span className="meta">{text(hour.time)}</span>
              <strong>
                {formatNumber(number(hour.temp))}
                {degree}
              </strong>
              <span className="meta">
                {hour.condition ? weatherCondition(text(hour.condition)) : ''}
                {precip(hour)}
              </span>
            </div>
          ))}
        </div>
      ) : null}
      {list(weather.days).length ? (
        <ul className="shown-list">
          {list(weather.days).map((day, index) => (
            <li key={index}>
              <div>
                <strong>{text(day.day)}</strong>
                {day.condition || day.precip ? (
                  <div className="meta">
                    {day.condition ? weatherCondition(text(day.condition)) : ''}
                    {precip(day)}
                  </div>
                ) : null}
              </div>
              <span className="shown-value">
                {formatNumber(number(day.low))}–{formatNumber(number(day.high))}
                {degree}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

export function ComparisonCard({ card }: { card: Card }) {
  return (
    <div className="shown-options">
      {list(card.options).map((option, index) => (
        <div key={index} className={`shown-option${option.recommended === true ? ' recommended' : ''}`}>
          <div className="shown-option-head">
            <strong>{text(option.name)}</strong>
            {option.recommended === true ? <span className="shown-composed-badge accent">{t('Recommended')}</span> : null}
          </div>
          {option.summary ? <div className="meta">{text(option.summary)}</div> : null}
          {list(option.facts).map((fact, at) => (
            <div key={`f${at}`} className="shown-progress-top">
              <span className="meta">{text(fact.label)}</span>
              <span>{text(fact.value)}</span>
            </div>
          ))}
          {strings(option.pros).map((pro, at) => (
            <div key={`p${at}`} className="good">
              + {pro}
            </div>
          ))}
          {strings(option.cons).map((con, at) => (
            <div key={`c${at}`} className="meta">
              − {con}
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

/** A card's link to a web page, else null: a page the card names opens only over http(s), as its source line does. */
const webPage = (value: unknown): string | null => {
  const page = text(value)
  return /^https?:\/\//i.test(page) ? page : null
}

const MEDIA_KINDS: Record<string, () => string> = { image: () => t('Photo'), video: () => t('Video'), audio: () => t('Audio') }

export function MediaCard({ card }: { card: Card }) {
  return (
    <div className="shown-media">
      {list(card.media).map((item, index) => {
        const url = text(item.url)
        if (!drawnImage(url)) return null
        const title = text(item.title) || (MEDIA_KINDS[text(item.kind)] ?? MEDIA_KINDS.image!)()
        const by = text(item.by)
        const caption = text(item.caption)
        const seconds = number(item.duration)
        const words = (
          <div className="shown-media-words">
            <strong>{title}</strong>
            {by || seconds ? (
              <span className="meta">
                {[by, seconds ? durationText(seconds) : ''].filter(Boolean).join(' · ')}
              </span>
            ) : null}
            {caption ? <span className="meta">{caption}</span> : null}
          </div>
        )
        if (item.kind === 'image')
          return (
            <figure key={index}>
              <a href={webPage(item.page) ?? url} target="_blank" rel="noreferrer">
                <img src={url} alt={caption || title} referrerPolicy="no-referrer" />
              </a>
              {item.title || caption || by ? words : null}
            </figure>
          )
        const artwork = text(item.artwork)
        return (
          <div key={index} className="shown-media-row">
            {drawnImage(artwork) ? <img src={artwork} alt="" referrerPolicy="no-referrer" /> : null}
            {words}
            {item.kind === 'video' ? (
              <a className="secondary-link" href={webPage(item.page) ?? url} target="_blank" rel="noreferrer">
                {t('Play')}
              </a>
            ) : (
              <audio controls preload="none" src={url} />
            )}
          </div>
        )
      })}
    </div>
  )
}

function durationText(seconds: number): string {
  const s = Math.round(seconds)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const rest = s % 60
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(rest).padStart(2, '0')}` : `${m}:${String(rest).padStart(2, '0')}`
}

export function PlacesCard({ card }: { card: Card }) {
  const places = list(card.places)
  const route = card.route && typeof card.route === 'object' ? (card.route as Record<string, unknown>) : null
  const directions = route ? mapsDirections(places, route) : null
  return (
    <div className="shown-places">
      {places.map((place, index) => {
        const rating = place.rating && typeof place.rating === 'object' ? (place.rating as Record<string, unknown>) : null
        const facts = [
          rating && number(rating.value) !== undefined ? `★ ${formatNumber(number(rating.value))}${number(rating.count) ? ` (${formatNumber(number(rating.count))})` : ''}` : '',
          ...['hours', 'price'].map(key => (place[key] && typeof place[key] === 'object' ? text((place[key] as Record<string, unknown>).text) : ''))
        ].filter(Boolean)
        const photo = place.photo && typeof place.photo === 'object' ? text((place.photo as Record<string, unknown>).url) : ''
        return (
          <div key={index} className="shown-place">
            {drawnImage(photo) ? <img src={photo} alt="" referrerPolicy="no-referrer" /> : null}
            <div>
              <a href={mapsPlace(place)} target="_blank" rel="noreferrer">
                <strong>{text(place.name)}</strong>
              </a>
              {place.address ? <div className="meta">{text(place.address)}</div> : null}
              {facts.length ? <div className="meta">{facts.join(' · ')}</div> : null}
              {place.note ? <div className="meta">{text(place.note)}</div> : null}
            </div>
          </div>
        )
      })}
      {directions ? (
        <a className="secondary-link" href={directions} target="_blank" rel="noreferrer">
          {t('Directions')}
        </a>
      ) : null}
    </div>
  )
}

type DiffFile = Record<string, unknown> & { path?: unknown; hunks?: unknown }
const DIFF_ID = /^cd-[0-9a-f]{16}$/
const DIFFS = '/api/plugins/conduit_push/boards/diffs'

/**
 * A diff card: its files with their counts, each opening to its lines. A card the plugin kept whole on the host
 * (the usual case) reads them from there the first time a file opens, on the chat's own profile.
 */
/** A diff card, its kept-diff read starting over for another diff or profile in the same place. */
export function DiffCard({ card }: { card: Card }) {
  // The chat's profile, which the transcript gives its pictures too.
  const profile = useContext(PictureProfile)
  const id = text(((card.diff ?? {}) as Record<string, unknown>).id)
  return <KeptDiffCard key={`${profile ?? ''}\u0000${id}`} card={card} profile={profile} />
}

function KeptDiffCard({ card, profile }: { card: Card; profile: string | null | undefined }) {
  const diff = (card.diff ?? {}) as Record<string, unknown>
  const files = list(diff.files) as DiffFile[]
  const whole = files.some(file => Array.isArray(file.hunks))
  const id = text(diff.id)
  const [read, setRead] = useState<{ files: DiffFile[] } | 'loading' | 'gone' | 'failed' | null>(null)
  // A lone file is drawn open, so it's wanted from the start, without waiting on its toggle.
  const [wanted, setWanted] = useState(files.length === 1 && files[0]!.binary !== true)
  /** Bumped when a file is opened after a failed read, which reads again. */
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (whole || !wanted || !DIFF_ID.test(id) || (read && read !== 'failed')) return
    let live = true
    setRead('loading')
    const path = `${DIFFS}?id=${encodeURIComponent(id)}${profile && profile !== 'default' ? `&profile=${encodeURIComponent(profile)}` : ''}`
    gateway.http('GET', path).then(
      answer => {
        const got = (answer as { diff?: { files?: unknown } } | null)?.diff
        if (live) setRead({ files: list(got?.files) as DiffFile[] })
      },
      e => live && setRead((e as { code?: unknown }).code === 404 ? 'gone' : 'failed')
    )
    return () => {
      live = false
    }
    // A failed read is tried again on the next open (`attempt`).
  }, [whole, wanted, id, profile, attempt])
  const shown = whole ? files : read && typeof read === 'object' ? read.files : files
  const more = number(diff.more_files) ?? 0
  return (
    <div className="shown-diff">
      <div className="meta">
        {t('{count} files changed', { count: String(files.length + more) })} · <span className="good">+{formatNumber(number(diff.added) ?? 0)}</span>{' '}
        <span className="bad">−{formatNumber(number(diff.removed) ?? 0)}</span>
      </div>
      {shown.map((file, index) => (
        <DiffFileView
          key={`${index}-${text(file.path)}`}
          file={file}
          open={shown.length === 1 && file.binary !== true}
          onOpen={() => {
            setWanted(true)
            // A failed read is tried again when a file is opened again.
            if (read === 'failed') setAttempt(n => n + 1)
          }}
          note={
            whole
              ? null
              : read === 'loading' || (wanted && read === null)
                ? t('Loading the changes…')
                : read === 'gone'
                  ? t('These changes are no longer kept on Hermes.')
                  : read === 'failed'
                    ? t("The changes couldn't be loaded.")
                    : null
          }
        />
      ))}
      {more ? <div className="meta">{t('{count} more files', { count: String(more) })}</div> : null}
    </div>
  )
}

const STATUS_NAMES: Record<string, () => string> = { added: () => t('Added'), deleted: () => t('Deleted'), renamed: () => t('Renamed') }

function DiffFileView({ file, open, onOpen, note }: { file: DiffFile; open: boolean; onOpen: () => void; note: string | null }) {
  const path = text(file.path)
  const name = file.status === 'renamed' && file.old_path ? `${text(file.old_path)} → ${path}` : path
  const status = STATUS_NAMES[text(file.status)]?.()
  const hunks = Array.isArray(file.hunks) ? list(file.hunks) : null
  return (
    <details className="shown-diff-file" open={open} onToggle={e => e.currentTarget.open && onOpen()}>
      <summary>
        <span className="shown-diff-path" title={name}>
          {name}
        </span>
        {status ? <span className="meta">{status}</span> : null}
        {file.binary === true ? (
          <span className="meta">{t('Binary')}</span>
        ) : (
          <span className="shown-diff-counts">
            <span className="good">+{formatNumber(number(file.added) ?? 0)}</span> <span className="bad">−{formatNumber(number(file.removed) ?? 0)}</span>
          </span>
        )}
      </summary>
      {file.binary === true ? (
        <p className="meta">{t('A binary file: no lines to show.')}</p>
      ) : hunks ? (
        <div className="shown-diff-lines">
          {hunks.map((hunk, index) => (
            <DiffHunk key={index} hunk={hunk} />
          ))}
          {file.cut === true ? <p className="meta">{t("Its other changes aren't shown.")}</p> : null}
        </div>
      ) : (
        <p className="meta">{note ?? (number(file.added) || number(file.removed) ? t('Loading the changes…') : t('No lines changed.'))}</p>
      )}
    </details>
  )
}

function DiffHunk({ hunk }: { hunk: Record<string, unknown> }) {
  let old = number(hunk.old_start) ?? 1
  let now = number(hunk.new_start) ?? 1
  const rows = strings(hunk.lines).map(line => {
    const kind = line[0] === '+' || line[0] === '-' ? line[0] : ' '
    const row = { kind, text: line.slice(1), old: kind === '+' ? '' : String(old), now: kind === '-' ? '' : String(now) }
    if (kind !== '+') old += 1
    if (kind !== '-') now += 1
    return row
  })
  return (
    <div className="shown-diff-hunk">
      <div className="meta">{`@@ -${number(hunk.old_start) ?? 1} +${number(hunk.new_start) ?? 1} @@${hunk.context ? ` ${text(hunk.context)}` : ''}`}</div>
      <table>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index} className={row.kind === '+' ? 'added' : row.kind === '-' ? 'removed' : undefined}>
              <td className="meta">{row.old}</td>
              <td className="meta">{row.now}</td>
              <td>{row.kind}</td>
              <td>{row.text}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** "From Open-Meteo", linked where the card gives its page: the phone's source line, under any card that names one. */
export function CardSource({ card }: { card: Card }) {
  const source = card.source && typeof card.source === 'object' ? (card.source as Record<string, unknown>) : null
  const name = source ? text(source.name) : ''
  if (!name) return null
  const url = text(source!.url)
  return (
    <div className="meta shown-source">
      {/^https?:\/\//i.test(url) ? (
        <a href={url} target="_blank" rel="noreferrer">
          {t('From {name}', { name })}
        </a>
      ) : (
        t('From {name}', { name })
      )}
    </div>
  )
}
