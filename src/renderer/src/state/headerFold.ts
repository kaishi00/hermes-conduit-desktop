/**
 * How much of the chat header fits beside its title (desktop issue 1155),
 * by the room inside the header (the chat's column, less the room kept for
 * Windows' caption buttons when nothing is beside the chat): all of it from
 * 430 px (the least a panel leaves the chat); under that Call keeps only its
 * icon; under 330 px New Window, Browser, Screen and Workbench move into the
 * header's ⋯ menu as well. Unmeasured (not drawn yet), it's all of it.
 */
export type HeaderFold = 'full' | 'compact' | 'folded'

export const HEADER_COMPACT_UNDER = 430
export const HEADER_FOLDED_UNDER = 330

export function headerFold(width: number | null): HeaderFold {
  if (width === null || width >= HEADER_COMPACT_UNDER) return 'full'
  return width >= HEADER_FOLDED_UNDER ? 'compact' : 'folded'
}
