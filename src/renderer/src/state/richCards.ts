/**
 * What the newer card kinds read (components/RichCards.tsx, desktop issue 1397): a forecast's conditions in words, and
 * a place's and a route's Apple Maps links, as the plugin's own Markdown for the cards writes them (card_schema.py
 * `_maps_params`, `_card_markdown`), which open in the browser on any computer.
 */
import { t } from '../../../shared/i18n'
import { number, text } from './boards'

const CONDITIONS: Record<string, () => string> = {
  clear: () => t('Clear'),
  partly_cloudy: () => t('Partly cloudy'),
  cloudy: () => t('Cloudy'),
  fog: () => t('Fog'),
  drizzle: () => t('Drizzle'),
  rain: () => t('Rain'),
  heavy_rain: () => t('Heavy rain'),
  thunderstorm: () => t('Thunderstorms'),
  snow: () => t('Snow'),
  sleet: () => t('Sleet'),
  wind: () => t('Windy')
}

/** A forecast's condition in words; one the plugin doesn't name stays as written. */
export const weatherCondition = (condition: string): string => (CONDITIONS[condition]?.() ?? condition)

type Place = Record<string, unknown>

const coords = (place: Place): string | null => {
  const lat = number(place.lat)
  const lon = number(place.lon)
  return lat === undefined || lon === undefined ? null : `${lat.toFixed(6)},${lon.toFixed(6)}`
}

const query = (pairs: [string, string][]) => pairs.map(([key, value]) => `${key}=${encodeURIComponent(value).replace(/%2C/g, ',')}`).join('&')

/** A place on Apple Maps: its name, at its coordinates or its address. */
export function mapsPlace(place: Place): string {
  const pairs: [string, string][] = [['q', text(place.name)]]
  const at = coords(place)
  if (at) pairs.push(['ll', at])
  else if (text(place.address)) pairs.push(['address', text(place.address)])
  return `https://maps.apple.com/?${query(pairs)}`
}

const MODES: Record<string, string> = { driving: 'd', walking: 'w', transit: 'r' }

/** A map card's route on Apple Maps, from its start (else where the user is) to its end; null when it names no place listed. */
export function mapsDirections(places: Place[], route: Record<string, unknown>): string | null {
  const to = number(route.to)
  const from = number(route.from)
  if (to === undefined || !places[to] || (from !== undefined && !places[from])) return null
  const where = (place: Place) => coords(place) ?? [text(place.name), text(place.address)].filter(Boolean).join(', ')
  const pairs: [string, string][] = [['daddr', where(places[to]!)]]
  if (from !== undefined) pairs.unshift(['saddr', where(places[from]!)])
  const mode = MODES[text(route.mode) || 'driving']
  if (mode) pairs.push(['dirflg', mode])
  return `https://maps.apple.com/?${query(pairs)}`
}
