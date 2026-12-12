// @vitest-environment happy-dom
/**
 * The scene setup, drawn: no page address when every shot is a clip or made by a render command, the address an
 * agent sets showing while it's open, and Save sending the trimmed address only when it changed.
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StudioView } from '../src/shared/studio'

let root: Root
let element: HTMLElement
let SceneSetup: (p: { v: StudioView }) => null
const STUDIO = '../src/renderer/src/studio/Studio'
const act$ = vi.fn(async (_id: string, _a: Record<string, unknown>) => ({}))

beforeEach(async () => {
  ;(window as unknown as { studio: unknown }).studio = { act: act$ }
  act$.mockClear()
  element = document.createElement('div')
  document.body.append(element)
  root = createRoot(element)
  SceneSetup = ((await import(/* @vite-ignore */ STUDIO)) as { SceneSetup: typeof SceneSetup }).SceneSetup
})

afterEach(() => {
  act(() => root.unmount())
  element.remove()
})

const view = (page: string, scenes: Record<string, unknown>[]): StudioView => ({ id: 'p1', page, plan: { scenes, music: null } }) as unknown as StudioView
const draw = (v: StudioView) => act(() => root.render(createElement(SceneSetup, { v })))
const input = () => element.querySelector('input') as HTMLInputElement | null
const save = () => [...element.querySelectorAll('button')].find(b => b.textContent === 'Save') as HTMLButtonElement
const type = (text: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input(), text)
    input()!.dispatchEvent(new Event('input', { bubbles: true }))
  })

describe('the scene setup, drawn', () => {
  it('asks for no page when every shot is a clip or made by a render command', () => {
    draw(view('', [{ id: 'a', file: 'a.mp4' }, { id: 'b', render: 'node render.js' }]))
    expect(input()).toBeNull()
    expect(element.textContent).toContain('Every shot here is a clip or made by a render command')
  })

  it('shows the address an agent sets while it is open, and saves only a changed one, trimmed', async () => {
    draw(view('http://localhost:5173', [{ id: 'a' }]))
    expect(input()?.value).toBe('http://localhost:5173')
    draw(view('http://localhost:5174', [{ id: 'a' }]))
    expect(input()?.value).toBe('http://localhost:5174')
    type(' http://localhost:5174 ')
    expect(save().disabled).toBe(true)
    // what the person is typing stays when the address changes under it
    type('http://localhost:30')
    draw(view('http://localhost:5174/?s=a', [{ id: 'a' }]))
    expect(input()?.value).toBe('http://localhost:30')
    type('http://localhost:3000 ')
    await act(async () => save().click())
    expect(act$).toHaveBeenCalledWith('p1', { op: 'configure', sceneUrl: 'http://localhost:3000' })
  })

  it('takes an address an agent sets once the person has cleared the field, rather than keeping it blank', () => {
    draw(view('http://localhost:5173', [{ id: 'a' }]))
    // the person clears it to type another and hasn't yet: the field is untouched, not an address of their own
    type('')
    expect(input()?.value).toBe('')
    draw(view('http://localhost:4000', [{ id: 'a' }]))
    expect(input()?.value).toBe('http://localhost:4000')
  })
})
