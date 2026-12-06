import { useFitWidth } from '../state/fitText'

/** A span whose text shrinks, down to `min` of its size, until its widest word fits (`useFitWidth`). */
export function FitText({ text, className, min }: { text: string; className?: string; min: number }) {
  const ref = useFitWidth<HTMLSpanElement>(text, min)
  return (
    <span ref={ref} className={className}>
      {text}
    </span>
  )
}
