import { useEffect, useRef, useState } from 'react'
import { faceFrames, frameShowing, type FaceFrames } from '../state/movingPicture'
import { onBeat } from '../state/motionBeat'
import { useFace } from '../state/useFace'

/**
 * A bot's moving picture, drawn on the app's beat (state/motionBeat.ts): an <img> plays each one in frames of its own,
 * so a list of moving faces redrew the window more often than anything else in it. It stops scrolled away or in a
 * hidden window. Its first frame stands in while it's read, and the <img> plays it where it can't be taken apart.
 */
export function MovingFace({ url, size }: { url: string; size: number }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const edge = Math.round(size * Math.min(3, window.devicePixelRatio || 1))
  const [read, setRead] = useState<{ of: string; frames: FaceFrames | null } | null>(null)
  const still = useFace(url, false)
  useEffect(() => {
    let live = true
    void faceFrames(url, edge).then(frames => live && setRead({ of: url, frames }))
    return () => {
      live = false
    }
  }, [url, edge])
  const frames = read?.of === url ? read.frames : undefined
  useEffect(() => {
    const element = canvas.current
    const context = element?.getContext('2d')
    if (!element || !context || !frames) return
    let drawn = -1
    const draw = (now: number) => {
      const frame = frameShowing(frames.ends, now)
      if (frame === drawn) return
      drawn = frame
      context.clearRect(0, 0, element.width, element.height)
      context.drawImage(frames.images[frame]!, 0, 0, element.width, element.height)
    }
    draw(performance.now())
    let off: (() => void) | null = onBeat(draw)
    const io =
      typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver(([entry]) => {
            if (entry?.isIntersecting) off ??= onBeat(draw)
            else (off?.(), (off = null))
          })
    io?.observe(element)
    return () => {
      off?.()
      io?.disconnect()
    }
  }, [frames])
  if (frames) return <canvas ref={canvas} width={edge} height={edge} />
  const shown = frames === null ? url : still
  return shown ? <img src={shown} alt="" draggable={false} /> : null
}
