const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const LINK = new RegExp('^conduit://widget/live-pages(?:\\?generation=(' + UUID + ')&page=(' + UUID + '))?$')
export const macWidgetTTL = 15 * 60_000

export interface MacWidgetPageLink { generation?: string; page?: string }

export function macWidgetPageLink(value: string): MacWidgetPageLink | null {
  const match = LINK.exec(value)
  if (!match) return null
  return match[1] && match[2] ? { generation: match[1], page: match[2] } : {}
}

export type MacWidgetResult = 'published' | 'cleared' | 'cancelled' | 'unavailable' | 'failed'
