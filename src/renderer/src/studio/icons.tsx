/** Studio's line icons: one stroke weight, drawn in the text colour around them. */
import type { CSSProperties, ReactElement } from 'react'

const P = {
  play: <path d="M7 5l12 7-12 7z" fill="currentColor" stroke="none" />,
  pause: <path d="M8 5v14M16 5v14" />,
  back: <path d="M11 6l-6 6 6 6M19 6l-6 6 6 6" />,
  fwd: <path d="M13 6l6 6-6 6M5 6l6 6-6 6" />,
  pin: (
    <>
      <path d="M12 21s-6-5.5-6-11a6 6 0 0112 0c0 5.5-6 11-6 11z" />
      <circle cx="12" cy="10" r="2" />
    </>
  ),
  circle: <circle cx="12" cy="12" r="8" />,
  pen: <path d="M4 20c3-1 5-3 8-7l4-4 3 3-4 4c-4 3-6 5-7 8z" />,
  region: <path d="M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4" />,
  compare: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M12 3v18" />
    </>
  ),
  lock: (
    <>
      <rect x="5" y="11" width="14" height="9" rx="2" />
      <path d="M8 11V8a4 4 0 018 0v3" />
    </>
  ),
  send: <path d="M12 19V5M6 11l6-6 6 6" />,
  chev: <path d="M6 9l6 6 6-6" />,
  chevl: <path d="M15 6l-6 6 6 6" />,
  chevr: <path d="M9 6l6 6-6 6" />,
  check: <path d="M5 12l5 5 9-10" />,
  film: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  folder: <path d="M3 7h6l2 2h10v10H3z" />,
  note: (
    <>
      <path d="M5 4h14v12l-4 4H5z" />
      <path d="M15 20v-4h4" />
    </>
  ),
  wave: <path d="M3 12h2M7 8v8M11 5v14M15 9v6M19 11v2" />,
  layers: (
    <>
      <path d="M12 4l9 5-9 5-9-5z" />
      <path d="M3 14l9 5 9-5" />
    </>
  ),
  dots: (
    <>
      <circle cx="5" cy="12" r="1.4" fill="currentColor" />
      <circle cx="12" cy="12" r="1.4" fill="currentColor" />
      <circle cx="19" cy="12" r="1.4" fill="currentColor" />
    </>
  ),
  x: <path d="M6 6l12 12M18 6L6 18" />,
  expand: <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />,
  hold: (
    <>
      <rect x="6" y="5" width="4" height="14" rx="1" />
      <rect x="14" y="5" width="4" height="14" rx="1" />
    </>
  ),
  panel: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M15 4v16" />
    </>
  ),
  shelf: (
    <>
      <rect x="3" y="4" width="8" height="7" rx="1.5" />
      <rect x="13" y="4" width="8" height="7" rx="1.5" />
      <path d="M3 15h18M3 19h18" />
    </>
  ),
  people: (
    <>
      <circle cx="9" cy="9" r="3.5" />
      <path d="M2.5 19c.8-3.2 3.3-5 6.5-5s5.7 1.8 6.5 5" />
      <path d="M16 5.5a3.5 3.5 0 010 7M18 14c1.8.6 3 2.2 3.5 5" />
    </>
  )
} satisfies Record<string, ReactElement>

export type StudioIcon = keyof typeof P

export function Ic({ n, s = 16, className, style }: { n: StudioIcon; s?: number; className?: string; style?: CSSProperties }) {
  return (
    <svg
      className={'ic' + (className ? ' ' + className : '')}
      aria-hidden="true"
      width={s}
      height={s}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={style}
    >
      {P[n]}
    </svg>
  )
}
