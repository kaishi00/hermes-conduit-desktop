/**
 * Every picture a chat draws, in the order it draws them (oldest first): a
 * message's attached pictures, a reply's `MEDIA:` pictures and its Markdown
 * pictures, a scheduled report's. The picture viewer pages through them all,
 * as the phone's does (ChatImageGallery), whichever picture opened it
 * (desktop#1161, Eric 2026-12-03: "scroll through everything, ordered
 * chronologically"). Read when a picture is clicked, never while drawing.
 */
import type { TranscriptItem } from './transcript'
import { cronReportMediaTags, mediaKind, splitReply } from './media'
import { baseName } from './text'
import { t } from '../../../shared/i18n'

export type ChatPicture = { kind: 'here'; src: string; name: string } | { kind: 'host'; path: string; name: string }

// `![alt](address "title")`, the address in <> or bare.
const MARKDOWN_PICTURE = /!\[([^\]\n]*)\]\(\s*(?:<([^>\n]+)>|([^)\s]+))(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\s*\)/g

/** Whether a Markdown picture's address opens in the viewer: a web address. A mosaic of a reply's pictures takes the same (Markdown.tsx). */
export function pagedPictureAddress(src: string): boolean {
  return /^https?:\/\//i.test(src)
}

/** The text with its code (fenced blocks and inline spans) blanked, so a Markdown example quoted there isn't taken for a picture. */
function withoutCode(text: string): string {
  let fence: string | null = null
  return text
    .split('\n')
    .map(line => {
      // A fence inside a quote counts as one; only a bare run of the same mark closes it.
      const bare = line.replace(/^(?:\s{0,3}>\s?)+/, '')
      const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(bare)?.[1]
      if (fence) {
        const closer = /^\s{0,3}(`{3,}|~{3,})\s*$/.exec(bare)?.[1]
        if (closer && closer[0] === fence[0] && closer.length >= fence.length) fence = null
        return ''
      }
      if (marker) {
        fence = marker
        return ''
      }
      return line.replace(/(`+)[\s\S]*?\1/g, span => ' '.repeat(span.length))
    })
    .join('\n')
}

/**
 * The Markdown pictures a reply draws as pictures that open larger: web
 * addresses, outside code, and not inside a link, where a picture is the
 * link's own (or its icon beside its words) and opens the link instead.
 */
export function markdownPictures(text: string): ChatPicture[] {
  if (!text.includes('![')) return []
  const plain = withoutCode(text)
  const pictures: ChatPicture[] = []
  for (const match of plain.matchAll(MARKDOWN_PICTURE)) {
    const src = (match[2] ?? match[3] ?? '').trim()
    // Inside a link's words when its paragraph has opened more [ than it closed before the picture.
    const paragraph = plain.slice(0, match.index ?? 0).split(/\n[ \t]*\n/).pop() ?? ''
    const inLink = (paragraph.match(/\[/g)?.length ?? 0) > (paragraph.match(/\]/g)?.length ?? 0)
    if (!inLink && pagedPictureAddress(src)) pictures.push({ kind: 'here', src, name: match[1]?.trim() || t('Image') })
  }
  return pictures
}

/** A reply's pictures in the order its blocks draw them. */
export function replyPictures(text: string): ChatPicture[] {
  const pictures: ChatPicture[] = []
  for (const block of splitReply(text)) {
    if (block.kind === 'markdown') pictures.push(...markdownPictures(block.text))
    else if (block.kind === 'media' && mediaKind(block.path) === 'image')
      pictures.push({ kind: 'host', path: block.path, name: block.alt || baseName(block.path) })
  }
  return pictures
}

export function chatPictures(items: readonly TranscriptItem[]): ChatPicture[] {
  const pictures: ChatPicture[] = []
  for (const item of items) {
    if (item.kind === 'user') {
      for (const a of item.attachments ?? []) {
        if (a.kind !== 'image') continue
        pictures.push(a.preview ? { kind: 'here', src: a.preview, name: baseName(a.value) } : { kind: 'host', path: a.value, name: baseName(a.value) })
      }
    } else if (item.kind === 'assistant') pictures.push(...replyPictures(item.text))
    else if (item.kind === 'cron') pictures.push(...replyPictures(cronReportMediaTags(item.report)))
  }
  return pictures
}
