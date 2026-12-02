/**
 * Drags with the pointer, as dnd kit reads it (components/Sortable.tsx), for
 * a test under happy-dom: `place` gives elements boxes (happy-dom lays
 * nothing out), and `drag` presses on one, moves past the 5 px that starts a
 * drag, then to a point, and lets go there.
 */
import { act } from 'react'

export function place(element: Element, box: { left: number; top: number; width: number; height: number }): void {
  const rect = { ...box, x: box.left, y: box.top, right: box.left + box.width, bottom: box.top + box.height, toJSON: () => ({}) }
  element.getBoundingClientRect = () => rect as DOMRect
}

function pointer(type: string, target: EventTarget, x: number, y: number): void {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, buttons: type === 'pointerup' ? 0 : 1 })
  Object.defineProperty(event, 'isPrimary', { value: true })
  Object.defineProperty(event, 'pointerId', { value: 1 })
  target.dispatchEvent(event)
}

/** Presses the middle of `source`, drags it to (x, y) in a few steps and lets go. */
export async function drag(source: Element, x: number, y: number): Promise<void> {
  await hold(source, x, y)
  await letGo(source, x, y)
}

/** Presses the middle of `source` and drags it to (x, y) in a few steps, still holding it there. */
export async function hold(source: Element, x: number, y: number): Promise<void> {
  const box = source.getBoundingClientRect()
  const from = { x: box.left + box.width / 2, y: box.top + box.height / 2 }
  await act(async () => pointer('pointerdown', source, from.x, from.y))
  for (const step of [0.1, 0.5, 1]) {
    await act(async () => pointer('pointermove', source.ownerDocument, from.x + (x - from.x) * step, from.y + (y - from.y) * step))
  }
}

/**
 * Lets go of a drag `hold` started, at (x, y). dnd kit keeps swallowing clicks
 * on the document for 50 ms after a drag (PointerSensor's detach), and every
 * test in a file shares that document, so this waits that out: a click the
 * next test makes is its own, not the end of this drag.
 */
export async function letGo(source: Element, x: number, y: number): Promise<void> {
  await act(async () => pointer('pointerup', source.ownerDocument, x, y))
  await act(() => new Promise(done => setTimeout(done, 60)))
}
