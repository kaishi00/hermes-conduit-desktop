/** The states the orb draws; Conduit uses a few (see components/Orb.tsx). */
export type OrbState = 'working' | 'searching' | 'solving' | 'listening' | 'connecting' | 'weaving' | 'composing' | 'breathing' | 'shaping'
export type OrbSize = 20 | 32 | 64
export type ModeKey = 'orbits' | 'globe' | 'rubik' | 'wave' | 'web' | 'braid' | 'ribbon' | 'ring' | 'morph'
export interface ModeOpts {
  [key: string]: number | undefined
}
export interface OrbFrame {
  dots: unknown[]
  lines: unknown[]
}
export interface OrbTint {
  r: number
  g: number
  b: number
}
export declare const MODE_FRAMES: Record<ModeKey, (size: number, t: number, opts: ModeOpts) => OrbFrame>
export declare const STATE_TO_MODE: Record<OrbState, ModeKey>
export declare function paintFrame(ctx: CanvasRenderingContext2D, frame: OrbFrame, dark: boolean, tint?: OrbTint): void
export declare function resolvePreset(state: OrbState, size: OrbSize): { mode: ModeKey; speed: number; opts: ModeOpts }
