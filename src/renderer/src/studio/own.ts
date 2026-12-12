/**
 * The person's own files, made elsewhere: dropped anywhere on the window, pasted, or dropped on an asset an agent
 * needs. Each goes on the shelf as theirs (main copies it into the production and approves it).
 */
import { useEffect, useRef, useState, type DragEvent as ReactDragEvent } from 'react'
import { t } from '@shared/i18n'
import { host } from './api'

export interface Added {
  added: string[]
  error?: string
}

const hasFiles = (e: DragEvent | ReactDragEvent) => !!e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files')

/** Puts files on the shelf: by their path when they are files on this computer, else by their bytes (a picture dragged out of a browser). */
export async function addOwnFiles(id: string, files: File[], need?: string): Promise<Added> {
  const paths: string[] = []
  const loose: File[] = []
  for (const f of files) {
    const p = host().pathOf?.(f) ?? ''
    if (p) paths.push(p)
    else loose.push(f)
  }
  const added: string[] = []
  const errors: string[] = []
  if (paths.length) {
    const r = await host().act(id, { op: 'add-own', paths: need ? paths.slice(0, 1) : paths, ...(need ? { need } : {}) })
    if (r.error) errors.push(r.error)
    const ok = r.ok as { added?: string[]; failed?: string[] } | null
    added.push(...(ok?.added ?? []))
    errors.push(...(ok?.failed ?? []))
  }
  const take = need && paths.length ? [] : loose.slice(0, need ? 1 : 20)
  if (need && files.length > 1) errors.push(t('Only the first file fills what was needed.'))
  if (!need && loose.length > take.length) errors.push(t('{n} more were left out; add up to 20 at a time.', { n: loose.length - take.length }))
  for (const f of take) {
    try {
      const r = await host().act(id, { op: 'add-own-bytes', name: f.name || 'pasted.png', bytes: new Uint8Array(await f.arrayBuffer()), ...(need ? { need } : {}) })
      if (r.error) errors.push(r.error)
      else added.push(...((r.ok as { added?: string[] } | null)?.added ?? []))
    } catch (e) {
      // a dropped file moved or deleted before it was read
      errors.push(t('Couldn’t read {name}: {why}', { name: f.name || 'pasted.png', why: (e as Error).message }))
    }
  }
  return { added, ...(errors.length ? { error: errors.join('\n') } : {}) }
}

/** A drop target for files (an asset an agent needs): its own drop wins over the window's. */
export function dropTarget(onFiles: (files: File[]) => void, onOver: (on: boolean) => void) {
  return {
    onDragOver: (e: ReactDragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      e.stopPropagation()
      onOver(true)
    },
    // moving onto the card's own text isn't leaving it
    onDragLeave: (e: ReactDragEvent) => {
      if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) onOver(false)
    },
    // the drop still reaches the window, which ends its drag veil and sees it was taken here (defaultPrevented)
    onDrop: (e: ReactDragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      onOver(false)
      onFiles(Array.from(e.dataTransfer.files))
    }
  }
}

/**
 * Files dropped anywhere on the production's window, or a picture pasted outside a text box, go on the shelf.
 * Returns whether files are being dragged over the window, and the line that says what happened.
 */
export function useOwnFiles(id: string, onAdded: (ids: string[]) => void): { dragging: boolean; said: string } {
  const [dragging, setDragging] = useState(false)
  const [said, setSaid] = useState('')
  const depth = useRef(0)
  const added = useRef(onAdded)
  added.current = onAdded
  useEffect(() => {
    let clear: ReturnType<typeof setTimeout> | undefined
    const say = (r: Added) => {
      clearTimeout(clear)
      setSaid(r.error ? r.error : r.added.length === 1 ? t('Added to the shelf as yours.') : t('Added {n} to the shelf as yours.', { n: r.added.length }))
      clear = setTimeout(() => setSaid(''), r.error ? 8000 : 3500)
      if (r.added.length) added.current(r.added)
    }
    const add = (files: File[]) => {
      if (files.length) void addOwnFiles(id, files).then(say, (e: Error) => say({ added: [], error: e.message }))
    }
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return
      depth.current++
      setDragging(true)
    }
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return
      depth.current = Math.max(0, depth.current - 1)
      if (!depth.current) setDragging(false)
    }
    const over = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault()
    }
    const drop = (e: DragEvent) => {
      depth.current = 0
      setDragging(false)
      if (!hasFiles(e) || e.defaultPrevented) return
      e.preventDefault()
      add(Array.from(e.dataTransfer!.files))
    }
    const paste = (e: ClipboardEvent) => {
      const el = e.target as HTMLElement | null
      if (el && (el.closest('input, textarea, select, [contenteditable="true"]') || el.isContentEditable)) return
      const files = Array.from(e.clipboardData?.files ?? [])
      if (!files.length) return
      e.preventDefault()
      add(files)
    }
    addEventListener('dragenter', enter)
    addEventListener('dragleave', leave)
    addEventListener('dragover', over)
    addEventListener('drop', drop)
    addEventListener('paste', paste)
    return () => {
      clearTimeout(clear)
      removeEventListener('dragenter', enter)
      removeEventListener('dragleave', leave)
      removeEventListener('dragover', over)
      removeEventListener('drop', drop)
      removeEventListener('paste', paste)
    }
  }, [id])
  return { dragging, said }
}
