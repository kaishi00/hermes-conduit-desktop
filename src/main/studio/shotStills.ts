import { execFile } from 'node:child_process'
import { lstatSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { t } from '../../shared/i18n'
import { MAX_SHOT_STILLS, shotListJSON, type ShotListSnapshot } from '../../shared/shotList'
import type { StudioView } from '../../shared/studio'
import { ffSlot, type Tools } from './media'

export interface LocalPreview {
  data: string
  tools: Tools
  current: () => StudioView | null
}

export type ShotStill = { frame: number; overlap: boolean; jpeg: Buffer }

// Prefer a frame clear of both transitions. A short occurrence can be entirely inside a dissolve.
export function samples({ shots }: ShotListSnapshot) {
  return shots.map((s, i) => {
    const start = s.cutStartFrame + s.crossfadeInFrames
    const end = shots[i + 1]?.cutStartFrame ?? s.cutEndFrameExclusive
    const overlap = start >= end
    const frame = overlap
      ? s.cutStartFrame + Math.floor((s.cutEndFrameExclusive - s.cutStartFrame) / 2)
      : start + Math.floor((end - start) / 2)
    return { frame, overlap }
  })
}

const run = promisify(execFile)
const unavailable = () => new Error(t('Picture not available'))

// Use the local assembly's own file. No renderer-supplied paths, hosted downloads or scene fallbacks.
export function localStills(v: StudioView, snapshot: ShotListSnapshot, expected: string, local?: LocalPreview) {
  const { key, frames, fps } = snapshot.workingCut
  if (!local || v.home || v.problem || snapshot.shots.length > MAX_SHOT_STILLS || !/^[a-f0-9]{12}$/.test(key)) throw unavailable()
  const { tools, data, current } = local
  const cuts = join(data, 'cuts')
  const file = join(cuts, 'cut-' + key + '.mp4')
  if (v.cuts.working?.file !== file) throw unavailable()
  function stamp() {
    try {
      if (!lstatSync(data).isDirectory() || !lstatSync(cuts).isDirectory()) throw unavailable()
      const s = lstatSync(file, { bigint: true })
      if (!s.isFile() || !s.size) throw unavailable()
      return [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join('/')
    } catch {
      throw unavailable()
    }
  }
  const before = stamp()
  const { id, folder } = v
  function check() {
    const now = current()
    if (!now || now.id !== id || now.folder !== folder || now.home || now.problem ||
        now.cuts.working?.file !== file || shotListJSON(now) !== expected || stamp() !== before)
      throw new Error(t('That Cut was made again since. Save the one showing now.'))
  }
  check()
  return {
    check,
    read: () => ffSlot(async (): Promise<ShotStill[]> => {
      check()
      const picks = samples(snapshot)
      const unique = [...new Set(picks.map(p => p.frame))].sort((a, b) => a - b)
      const dir = await mkdtemp(join(tmpdir(), 'studio-frames-'))
      try {
        const opts = { cwd: dir, windowsHide: true, timeout: 90_000, maxBuffer: 64 * 1024 }
        const input = ['-v', 'error', '-protocol_whitelist', 'file', '-f', 'mov', '-i', file]
        const { stdout } = await run(tools.ffprobe, [...input, '-select_streams', 'v:0', '-count_packets',
          '-show_entries', 'stream=r_frame_rate,nb_read_packets', '-of', 'json'], opts)
        const stream = JSON.parse(stdout).streams[0]
        const [n, d] = stream.r_frame_rate.split('/').map(Number)
        if (Number(stream.nb_read_packets) !== frames || !(Math.abs(n / d - fps) < 0.00001)) throw unavailable()

        // Select decoded frame numbers in one pass. Numbered images arrive in decode order.
        const select = unique.map(f => 'eq(n\\,' + f + ')').join('+')
        await run(tools.ffmpeg, ['-nostdin', '-xerror', ...input, '-map', '0:v:0', '-map_metadata', '-1',
          '-vf', 'select=' + select + ',scale=320:180:force_original_aspect_ratio=decrease,pad=320:180:(ow-iw)/2:(oh-ih)/2,setsar=1',
          '-fps_mode', 'passthrough', '-frames:v', String(unique.length), '-c:v', 'mjpeg', '-q:v', '3',
          '-threads', '1', 'frame-%d.jpg'], opts)
        const pictures = await Promise.all(unique.map((_, i) => readFile(join(dir, 'frame-' + (i + 1) + '.jpg'))))
        if (pictures.some(b => b.length > 120 * 1024 || b[0] !== 255 || b[1] !== 216)) throw unavailable()
        return picks.map(p => ({ ...p, jpeg: pictures[unique.indexOf(p.frame)] }))
      } catch {
        throw unavailable()
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    })
  }
}
