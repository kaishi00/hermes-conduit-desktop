import { useEffect, useState, type ReactNode } from 'react'
import { t } from '@shared/i18n'
import { usePageTheme } from '../state/pageTheme'

/**
 * A Mermaid diagram drawn in place of its ```mermaid code block, as the
 * phone's MarkupBlock draws one: in a reply, a Markdown file in the Folder and
 * one in Artifacts (desktop issue 1043). Mermaid is bundled and loaded the
 * first time a diagram shows, so a chat without one never pays for it.
 *
 * Until it has drawn, and when it can't (a reply still streaming its block,
 * a diagram Mermaid can't read), the block shows its source as any code block
 * does, with a line saying it couldn't be drawn once Mermaid has refused it.
 */

type Mermaid = (typeof import('mermaid'))['default']

let loading: Promise<Mermaid> | null = null
let configured = ''
let drawn = 0

/** The last diagrams drawn, by look and source, so a block drawn again (a redraw, a reopened file) shows at once. */
const kept = new Map<string, string>()
const KEPT_MAX = 40

/** Whether a code block's class names it Mermaid (`language-mermaid`, from a ```mermaid fence). */
export function isMermaidClass(className: unknown): boolean {
  return typeof className === 'string' && /(^|\s)language-mermaid(\s|$)/.test(className)
}

const keptKey = (source: string, light: boolean) => `${light ? 'default' : 'dark'}\n${source}`

/** A diagram drawn before in this look and source, or undefined, leaving the kept order as it is (safe in a render). */
export function peekMermaid(source: string, light: boolean): string | undefined {
  return kept.get(keptKey(source, light))
}

/** As peekMermaid, and a hit counts as a use, so a diagram kept in use outlives ones drawn since. */
function takeKept(source: string, light: boolean): string | undefined {
  const key = keptKey(source, light)
  const hit = kept.get(key)
  if (hit !== undefined) {
    kept.delete(key)
    kept.set(key, hit)
  }
  return hit
}

/** Mermaid, imported once; an import that failed (a chunk that didn't load) is tried again by the next draw. */
function loadMermaid(): Promise<Mermaid> {
  const attempt = (loading ??= import('mermaid').then(m => m.default))
  attempt.catch(() => {
    if (loading === attempt) loading = null
  })
  return attempt
}

/** One draw at a time: Mermaid's look is global, so a draw started in one look never finishes in another. */
let queue: Promise<unknown> = Promise.resolve()

/** The diagram's SVG, drawn by Mermaid in the light or dark look; throws what Mermaid refused. */
export function drawMermaid(source: string, light: boolean): Promise<string> {
  const hit = takeKept(source, light)
  if (hit !== undefined) return Promise.resolve(hit)
  const turn = queue.then(async () => {
    const look = light ? 'default' : 'dark'
    const again = takeKept(source, light)
    if (again !== undefined) return again
    const mermaid = await loadMermaid()
    if (configured !== look) {
      // `strict`: no script or click handlers in the SVG, and its labels sanitized.
      mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: look, suppressErrorRendering: true, fontFamily: 'inherit' })
      configured = look
    }
    const { svg } = await mermaid.render(`conduit-mermaid-${++drawn}`, source)
    kept.set(keptKey(source, light), svg)
    if (kept.size > KEPT_MAX) kept.delete(kept.keys().next().value!)
    return svg
  })
  queue = turn.catch(() => undefined)
  return turn
}

/** How long a changing source waits before it's drawn, so a block streaming in isn't drawn per token. */
const SETTLE_MS = 250

export function MermaidDiagram({ source, fallback }: { source: string; fallback: ReactNode }) {
  const light = usePageTheme()?.light ?? false
  const key = `${light}\n${source}`
  // A diagram drawn before shows from the first frame, with no wait and no flash of its source.
  const [shown, setShown] = useState<{ key: string; svg?: string; failed?: true } | null>(() => {
    const svg = peekMermaid(source, light)
    return svg === undefined ? null : { key, svg }
  })
  useEffect(() => {
    let live = true
    const hit = peekMermaid(source, light)
    if (hit !== undefined) {
      setShown(current => (current?.key === key && current.svg === hit ? current : { key, svg: hit }))
      return
    }
    const timer = setTimeout(() => {
      drawMermaid(source, light).then(
        svg => live && setShown({ key, svg }),
        () => live && setShown({ key, failed: true })
      )
    }, SETTLE_MS)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [key, source, light])
  // A diagram drawn for the source before keeps showing while the new one draws, so an edit or a theme change doesn't flash the code.
  if (shown?.svg) {
    return <div className="mermaid-diagram" role="img" aria-label={t('Mermaid diagram')} dangerouslySetInnerHTML={{ __html: shown.svg }} />
  }
  return (
    <>
      {fallback}
      {shown?.failed && shown.key === key ? <p className="meta mermaid-failed">{t("Couldn't draw this diagram.")}</p> : null}
    </>
  )
}
