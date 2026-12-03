/**
 * Every picture a chat draws, in the order it draws them (oldest first): a
 * message's attached pictures, a reply's `MEDIA:` pictures and its Markdown
 * pictures, a scheduled report's. The picture viewer pages through them all,
 * as the phone's does (ChatImageGallery), whichever picture opened it
 * (desktop#1161, Eric 2026-12-03: "scroll through everything, ordered
 * chronologically"). Read when a picture is clicked, never while drawing.
 */
import type { TranscriptItem } from './transcript'
import { mediaKind, splitReply } from './media'
import { baseName } from './text'
import { t } from '../../../shared/i18n'

export type ChatPicture = { kind: 'here'; src: string; name: string } | { kind: 'host'; path: string; name: string }

// `![alt](address "title")`, the address in <> or bare.
const MARKDOWN_PICTURE = /!\[([^\]\n]*)\]\(\s*(?:<([^>\n]+)>|([^)\s]+))(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\s*\)/g

/** The Markdown pictures a reply draws: web addresses only, as the reply's Markdown allows. */
export function markdownPictures(text: string): ChatPicture[] {
  if (!text.includes('![')) return []
  const pictures: ChatPicture[] = []
  for (const match of text.matchAll(MARKDOWN_PICTURE)) {
    const src = (match[2] ?? match[3] ?? '').trim()
    if (/^https?:\/\//i.test(src)) pictures.push({ kind: 'here', src, name: match[1]?.trim() || t('Image') })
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
    else if (item.kind === 'cron') pictures.push(...replyPictures(item.report))
  }
  return pictures
}
