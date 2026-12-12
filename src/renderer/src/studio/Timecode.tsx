/** A time in the film as people read it, minutes and seconds, with the frame after it dimmed: 0:20:18. */
export function timecode(frame: number, fps: number): { clock: string; frames: string } {
  const f = Math.max(0, Math.round(frame))
  const per = Math.max(1, Math.round(fps))
  const all = Math.floor(f / fps)
  const h = Math.floor(all / 3600)
  const m = Math.floor((all % 3600) / 60)
  const s = String(all % 60).padStart(2, '0')
  // the frame within its second, counted at the rate's whole frames (NTSC's 23.976 counts 0 to 23)
  const within = Math.min(per - 1, Math.round(f - all * fps))
  return { clock: h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`, frames: String(within).padStart(2, '0') }
}

export function Timecode({ frame, fps, of, className }: { frame: number; fps: number; of?: number; className?: string }) {
  const tc = timecode(frame, fps)
  return (
    <span className={'timecode tn' + (className ? ' ' + className : '')} title={`${(frame / fps).toFixed(3)} s · frame ${Math.round(frame)}`}>
      <b>
        {tc.clock}
        <span className="frames">:{tc.frames}</span>
      </b>
      {of ? <span className="of"> / {timecode(of, fps).clock}</span> : null}
    </span>
  )
}
