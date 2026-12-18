import { PRESENTATION_MARKER } from './livePresentation'

export interface EditableSlide {
  title: string
  body: string
}

export const MAX_EDITABLE_SLIDES = 40
export const MAX_SLIDE_TITLE = 120
export const MAX_SLIDE_BODY = 720
export const MAX_EDITABLE_HTML_BYTES = 512 * 1024

const HEAD = '<!doctype html>\n' + PRESENTATION_MARKER + '\n<!-- conduit:editable-slides-v1 -->\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">\n'
const DATA = '<script type="application/json" id="conduit-editable-slides">'
const FILE_CSS = `<style>
:root{color-scheme:dark;font:1rem system-ui,sans-serif;color:#f6f8ff;background:#111827}
body{margin:0;padding:clamp(.75rem,4vw,3rem)}
main{max-width:72rem;margin:auto;display:grid;gap:1.25rem}
section{box-sizing:border-box;padding:clamp(1.5rem,7vw,5rem);min-height:clamp(18rem,48vw,36rem);
display:flex;flex-direction:column;justify-content:center;border:1px solid #415679;border-radius:1.125rem;
background:linear-gradient(145deg,#263655,#151f36);overflow-wrap:anywhere}
h1,h2{margin:0 0 .5em;font-size:clamp(1.5rem,5.4vw,4rem);line-height:1.12;letter-spacing:-.035em}
p{white-space:pre-wrap;margin:0;color:#e3ebff;font-size:clamp(1rem,2.3vw,1.45rem);line-height:1.55}
@media print{:root{color:#151f36;background:#fff}body{padding:0}section{break-after:page;background:#fff}p{color:inherit}}
</style>`

const htmlText = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

/** Only text goes into the document, never a user-provided tag, script, CSS, or attribute. */
export function renderEditablePresentation(slides: readonly EditableSlide[]): string {
  const model = JSON.stringify(slides.map(({ title, body }) => ({ title, body }))).replace(/</g, '\\u003c')
  return HEAD + '<title>' + htmlText(slides[0]?.title.trim() || 'Conduit') + '</title>\n' + FILE_CSS + '\n' + DATA + model + '</script>\n' +
    '</head><body><main data-conduit-deck>\n' + slides.map(({ title, body }, i) => {
      const heading = i === 0 ? 'h1' : 'h2'
      return '<section data-conduit-slide><' + heading + '>' + htmlText(title) + '</' + heading + '><p>' + htmlText(body) + '</p></section>'
    }).join('\n') + '\n</main></body></html>\n'
}

/**
 * A file must be the canonical text-only export. Do not execute, parse as DOM, or
 * silently flatten any third-party HTML, even if it quotes our marker.
 */
export function readEditablePresentation(file: string): EditableSlide[] | null {
  if (!file.startsWith(HEAD) || new TextEncoder().encode(file).byteLength > MAX_EDITABLE_HTML_BYTES) return null
  const start = file.indexOf(DATA, HEAD.length)
  if (start < 0) return null
  const end = file.indexOf('</script>', start + DATA.length)
  if (end < 0) return null
  try {
    const model: unknown = JSON.parse(file.slice(start + DATA.length, end))
    if (!Array.isArray(model) || model.length === 0 || model.length > MAX_EDITABLE_SLIDES) return null
    const slides: EditableSlide[] = []
    for (const slide of model) {
      if (!slide || typeof slide !== 'object' || Array.isArray(slide) || Object.keys(slide).length !== 2 ||
          typeof slide.title !== 'string' || slide.title.length > MAX_SLIDE_TITLE ||
          typeof slide.body !== 'string' || slide.body.length > MAX_SLIDE_BODY) return null
      slides.push({ title: slide.title, body: slide.body })
    }
    return renderEditablePresentation(slides) === file ? slides : null
  } catch {
    return null
  }
}

export interface DeckSnapshot {
  slides: readonly EditableSlide[]
  index: number
}

export interface DeckHistory {
  current: DeckSnapshot
  undo: readonly DeckSnapshot[]
  redo: readonly DeckSnapshot[]
  /** Multiple keystrokes before blur undo together. */
  typing?: 'title' | 'body'
}

export type DeckEdit =
  | { type: 'select'; index: number }
  | { type: 'text'; field: 'title' | 'body'; value: string }
  | { type: 'blur' | 'add' | 'remove' | 'undo' | 'redo' }
  | { type: 'move'; by: -1 | 1 }
  | { type: 'replace'; slides: readonly EditableSlide[] }

const MAX_HISTORY = 80
export function editableHistory(slides: readonly EditableSlide[] = [{ title: '', body: '' }]): DeckHistory {
  return { current: { slides, index: 0 }, undo: [], redo: [] }
}

export function editDeck(history: DeckHistory, action: DeckEdit): DeckHistory {
  const { current, undo, redo, typing } = history
  const { slides, index } = current
  const within = (i: number) => i >= 0 && i < slides.length
  const record = (next: DeckSnapshot, field?: 'title' | 'body'): DeckHistory => ({
    current: next,
    undo: field && field === typing ? undo : [...undo, current].slice(-MAX_HISTORY),
    redo: [],
    typing: field
  })
  switch (action.type) {
    case 'select':
      return within(action.index) ? { ...history, current: { slides, index: action.index }, typing: undefined } : history
    case 'text': {
      const value = action.value.slice(0, action.field === 'title' ? MAX_SLIDE_TITLE : MAX_SLIDE_BODY)
      if (slides[index]![action.field] === value) return history
      return record({ index, slides: slides.map((slide, i) => i === index ? { ...slide, [action.field]: value } : slide) }, action.field)
    }
    case 'blur':
      return typing ? { ...history, typing: undefined } : history
    case 'add':
      return slides.length < MAX_EDITABLE_SLIDES
        ? record({ index: index + 1, slides: [...slides.slice(0, index + 1), { title: '', body: '' }, ...slides.slice(index + 1)] })
        : history
    case 'remove':
      return slides.length > 1
        ? record({ index: Math.min(index, slides.length - 2), slides: slides.filter((_, i) => i !== index) })
        : history
    case 'move': {
      const at = index + action.by
      if (!within(at)) return history
      const copy = [...slides]
      ;[copy[index], copy[at]] = [copy[at]!, copy[index]!]
      return record({ index: at, slides: copy })
    }
    case 'undo':
      return undo.length ? { current: undo[undo.length - 1]!, undo: undo.slice(0, -1), redo: [...redo, current] } : history
    case 'redo':
      return redo.length ? { current: redo[redo.length - 1]!, redo: redo.slice(0, -1), undo: [...undo, current] } : history
    case 'replace':
      return editableHistory(action.slides)
  }
}
