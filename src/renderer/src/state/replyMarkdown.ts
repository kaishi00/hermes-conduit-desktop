/**
 * How a reply's text is read as Markdown: one parser for the transcript and
 * for the picture viewer's gallery, so the gallery holds exactly the pictures
 * the transcript draws (desktop#1213, from the reviews of #1208). The gallery
 * used to scan the text with its own rules for code fences and link brackets,
 * and those rules disagreed with the drawing on a stray `[`, an escaped
 * bracket, or a `> ```` line inside a fence.
 */
import remarkBreaks from 'remark-breaks'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import remarkParse from 'remark-parse'
import { unified, type PluggableList } from 'unified'
import { withFoldsApart } from './htmlInReplies'
import { withMathMarked } from './replyMath'

/**
 * A node of the parsed tree, as far as the gallery reads it: an image's address
 * and alt text, a link's children, code.
 */
export type MarkdownNode = {
  type: string
  value?: string
  url?: string
  alt?: string | null
  identifier?: string
  children?: MarkdownNode[]
}

// A single newline is a line break, as replies are written for chat, not for a page
// (remarkBreaks); GFM for tables, strikethrough and autolinks; math with
// `$$…$$` only, as withMathMarked writes it. The transcript adds its own
// transformers (cards, text tags) on top of this list, which change no syntax.
export const replySyntaxPlugins: PluggableList = [
  [remarkGfm, { singleTilde: false }],
  [remarkMath, { singleDollarTextMath: false }],
  remarkBreaks
]

const parser = unified().use(remarkParse).use(replySyntaxPlugins)

/** A reply's text, read the way the transcript reads it. */
export function replyMarkdown(text: string): MarkdownNode {
  return parser.parse(withMathMarked(withFoldsApart(text))) as unknown as MarkdownNode
}

/**
 * A reply's text read as it was written, without the two rewrites above, so every node's `position` counts in that
 * text: what a reader replacing words in place needs (speech, desktopCards.ts).
 */
export function replyMarkdownAsWritten(text: string): MarkdownNode {
  return parser.parse(text) as unknown as MarkdownNode
}
