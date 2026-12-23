import { STUDIO_FPS, type StudioView } from './studio'

export const MAX_SHOT_STILLS = 48
export type ShotListFormat = 'json' | 'html' | 'frames'
export type SaveShotList = { op: 'save-shot-list'; folder: string; host: string | null; expected: string; format?: ShotListFormat }

/** Only what the Working Cut records. No paths, notes, prompts or guesses from the current plan.
 * Repeated scenes get one row per occurrence. Frame ranges are zero-based and half-open. */
export function shotList(v: StudioView) {
  const c = v.cuts.working
  if (!c || !text(c.key) || !Array.isArray(c.items) || !c.items.length || !Array.isArray(c.starts) || c.starts.length !== c.items.length) return null
  const fps = c.fps ?? STUDIO_FPS
  if (!Number.isFinite(fps) || fps < 1 || !Array.isArray(c.missing) || !c.missing.every(text)) return null

  const shots = []
  let end = 0
  for (const [i, item] of c.items.entries()) {
    const start = c.starts[i]
    const fade = item.xfadeIn ?? 0
    const length = item.out - item.in
    if (!text(item.id) || !text(item.hash) || !Number.isSafeInteger(item.version) || item.version < 1) return null
    if (![start, item.in, item.out, fade].every(n => Number.isSafeInteger(n) && n >= 0)) return null
    if (length <= 0 || start !== end - fade || fade > length || (i && start < c.starts[i - 1])) return null
    end = start + length
    if (!Number.isSafeInteger(end)) return null
    const scene = v.scenes[item.id]?.id === item.id ? v.scenes[item.id] : undefined
    shots.push({
      shot: i + 1,
      sceneId: item.id,
      renderVersion: item.version,
      renderHash: item.hash,
      approved: scene?.approved === null ? false : text(scene?.approved) ? scene.approved === item.hash : null,
      matchesCurrentScene: text(scene?.hash) ? scene.hash === item.hash : null,
      cutStartFrame: start,
      cutEndFrameExclusive: end,
      startSeconds: start / fps,
      endSecondsExclusive: end / fps,
      renderInFrame: item.in,
      renderOutFrameExclusive: item.out,
      crossfadeInFrames: fade
    })
  }
  if (end !== c.frames || !text(v.id) || !text(v.title)) return null
  return {
    film: { id: v.id, title: v.title },
    workingCut: { key: c.key, fps, frames: end, missingScenes: [...c.missing] },
    shots
  }
}

export type ShotListSnapshot = NonNullable<ReturnType<typeof shotList>>

export function shotListJSON(v: StudioView): string | null {
  const snapshot = shotList(v)
  return snapshot && serializeShotList(snapshot)
}

export function serializeShotList(snapshot: ShotListSnapshot): string {
  return JSON.stringify(snapshot, null, 2) + '\n'
}

const text = (value: unknown): value is string => typeof value === 'string' && !!value.trim()
