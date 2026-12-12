/** A shot's stills on a strip, drawn from its render's filmstrip (one JPEG per render) instead of seeking the video. */
import { STRIP_H, STRIP_W, stripOf, studioFileUrl, type CutItem, type StudioView } from '@shared/studio'
import { stripStills } from './layout'

export function Filmstrip({ v, item, width, height }: { v: Pick<StudioView, 'scenes' | 'folder' | 'files'>; item: Pick<CutItem, 'id' | 'hash' | 'in' | 'out'>; width: number; height: number }) {
  const r = v.scenes[item.id]?.renders.find(x => x.hash === item.hash)
  const url = r?.strip ? studioFileUrl(v, stripOf(r.file)) : null
  if (!r?.strip || !url || width <= 0) return null
  const tw = (height * STRIP_W) / STRIP_H
  return (
    <span className="film" aria-hidden="true">
      {stripStills({ in: item.in, out: item.out, width, height, strip: r.strip }).map((s, k) => {
        // a still wider than a tile scales the tile up and crops it, so no neighbour shows at its edges
        const sc = Math.max(1, s.w / tw)
        return (
          <span
            key={k}
            className="still"
            style={{
              left: s.x,
              width: s.w,
              backgroundImage: `url("${url}")`,
              backgroundSize: `${r.strip!.count * tw * sc}px ${height * sc}px`,
              backgroundPosition: `${-(s.tile * tw * sc) + (s.w - tw * sc) / 2}px ${(height - height * sc) / 2}px`
            }}
          />
        )
      })}
    </span>
  )
}
