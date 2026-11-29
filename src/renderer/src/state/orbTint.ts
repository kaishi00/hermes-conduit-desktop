import type { OrbTint } from '../vendor/thinking-orbs/engine.js'

/** A CSS #rrggbb color as the orb's tint, or none when it isn't one. */
export function hexTint(value: string): OrbTint | undefined {
  const hex = value.trim().match(/^#([0-9a-f]{6})$/i)?.[1]
  if (!hex) return undefined
  return { r: parseInt(hex.slice(0, 2), 16), g: parseInt(hex.slice(2, 4), 16), b: parseInt(hex.slice(4, 6), 16) }
}
