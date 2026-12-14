/**
 * The quotes waiting in a chat's composer, shared with its transcript (issue 1672): the transcript marks each quoted
 * passage with the number of its chip, and a click on a mark opens that chip's comment, as the composer's own click does.
 * One desk per chat pane (the main chat, a chat window, the chat beside it, Quick ask), made where the pane draws both.
 */
import { useState, useSyncExternalStore } from 'react'
import type { ReplyReference } from './quote'

/** A quote's mark in the transcript: its chip's number, the row it came from, and the words to find there. */
export interface QuoteMark {
  n: number
  source: string
  text: string
  /** A passage, marked where it stands; a whole message gets its number alone. */
  passage: boolean
}

const NONE: QuoteMark[] = []

export class QuoteDesk {
  private marks: QuoteMark[] = NONE
  private listeners = new Set<() => void>()
  private editors = new Set<(n: number) => void>()

  readonly get = (): QuoteMark[] => this.marks

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** The composer's quotes now; only those taken from a row of this chat are marked. */
  publish(quotes: readonly ReplyReference[]): void {
    const next = quotes.flatMap((q, i): QuoteMark[] => (q.source ? [{ n: i + 1, source: q.source, text: q.text, passage: !!q.passage }] : []))
    const same = next.length === this.marks.length && next.every((m, i) => {
      const was = this.marks[i]!
      return m.n === was.n && m.source === was.source && m.text === was.text && m.passage === was.passage
    })
    if (same) return
    this.marks = next.length ? next : NONE
    for (const listener of this.listeners) listener()
  }

  /** A mark's click: the composer opens quote `n`'s comment. */
  edit(n: number): void {
    for (const editor of this.editors) editor(n)
  }

  onEdit(editor: (n: number) => void): () => void {
    this.editors.add(editor)
    return () => this.editors.delete(editor)
  }
}

/** A desk for a pane, made once. */
export function useQuoteDesk(): QuoteDesk {
  return useState(() => new QuoteDesk())[0]
}

const noSubscribe = () => () => {}
const noMarks = () => NONE

/** The marks a transcript draws now; none without a desk. */
export function useQuoteMarks(desk: QuoteDesk | undefined): QuoteMark[] {
  const get = desk?.get ?? noMarks
  return useSyncExternalStore(desk?.subscribe ?? noSubscribe, get, get)
}
