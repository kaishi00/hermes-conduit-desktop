// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { settle } from './hookHarness'

const no = () => undefined
const cut = (key: string, frames: number) => ({
  key, file: `/fake/cut-${key}.mp4`, items: [{ id: 'shot', hash: 'one', version: 1, in: 0, out: frames, xfadeIn: 0 }],
  starts: [0], frames, missing: [], at: 0
})

it('Save video sends the visible held Cut key, before a newer Working Cut is loaded', async () => {
  const path = '../src/renderer/src/studio/Cut'
  const { Cut } = await import(/* @vite-ignore */ path) as { Cut: (props: Record<string, unknown>) => null }
  const calls: Array<Record<string, unknown>> = []
  ;(window as unknown as { studio: unknown }).studio = { act: async (_id: string, a: Record<string, unknown>) => (calls.push(a), { ok: {} }) }
  const div = document.createElement('div')
  document.body.append(div)
  const root = createRoot(div)
  const fixture = { id: 'fixture', files: 'http://127.0.0.1:1/p/fixture/file?k=x', passes: [], scenes: {}, queue: [], plan: { scenes: [{ id: 'shot' }] }, sources: [], board: [], changes: [], notes: [] }
  const draw = (working: ReturnType<typeof cut>) => act(() => root.render(createElement(Cut, {
    v: { ...fixture, cuts: { working } }, detail: false, onDetail: no, focus: null, onStage: no
  })))
  const button = (name: string) => [...div.querySelectorAll('button')].find(b => b.textContent?.trim() === name) as HTMLButtonElement
  const errors = vi.spyOn(console, 'error')
  try {
    draw(cut('shown', 24))
    await settle()
    const clip = div.querySelector('video')!
    act(() => {
      clip.currentTime = 0.4
      clip.dispatchEvent(new Event('timeupdate'))
    })
    draw(cut('hidden', 48))
    await settle()
    expect(div.textContent).toContain('Load')
    act(() => button('Save video').click())
    act(() => button('Export full quality…').click())
    await settle()
    expect(calls.find(x => x.op === 'export-cut')).toEqual({ op: 'export-cut', cut: 'working', key: 'shown' })
    expect(errors.mock.calls.map(args => args.join(' ')).filter(message => /NaN/.test(message) && /width/.test(message))).toEqual([])
  } finally {
    errors.mockRestore()
    act(() => root.unmount())
    div.remove()
  }
})
