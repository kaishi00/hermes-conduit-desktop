/** What a Tab key press keeps: the key, its modifiers, and whether an IME is composing. */
export type TabPress = {
  key: string
  shiftKey?: boolean
  metaKey?: boolean
  ctrlKey?: boolean
  altKey?: boolean
  /** React keeps the native IME state on nativeEvent; a plain KeyboardEvent has isComposing itself. */
  nativeEvent?: { isComposing?: boolean }
  isComposing?: boolean
}

/** A bare Tab — no Shift, Cmd, Ctrl or Alt, and not while composing — is the shared two-space indent. Shift+Tab and the modifier chords keep their own meaning. */
export function isIndentTab(e: TabPress): boolean {
  return e.key === 'Tab' && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && !(e.nativeEvent?.isComposing ?? e.isComposing)
}

/** Inserts two spaces at the caret (replacing any selection) and returns the text with the caret after them. */
export function insertTwoSpaces(draft: string, selectionStart: number, selectionEnd: number): { draft: string; caret: number } {
  // Textarea offsets count a CRLF pair as one UTF-16 unit. Expand both
  // boundaries in the source, keeping the returned caret in textarea units.
  let from = selectionStart
  let to = selectionEnd
  for (let i = draft.indexOf('\r\n'); i >= 0 && i < to; i = draft.indexOf('\r\n', i + 2)) {
    if (i < from) from++
    to++
  }
  return { draft: `${draft.slice(0, from)}  ${draft.slice(to)}`, caret: selectionStart + 2 }
}
