// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'

const testGlobals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
testGlobals.IS_REACT_ACT_ENVIRONMENT = true

/** The kept-diff reads made, and how the next ones answer. */
const reads: string[] = []
let fails = 0
vi.mock('../src/renderer/src/gateway', () => ({
  gateway: {
    http: async (_method: string, path: string) => {
      reads.push(path)
      if (fails > 0) {
        fails--
        throw Object.assign(new Error('offline'), { code: 503 })
      }
      return { diff: { files: [{ path: 'app.ts', status: 'modified', hunks: [{ old_start: 1, new_start: 1, lines: ['-old line', '+new line'] }] }] } }
    }
  }
}))

// A diff card as the plugin answers a long diff (desktop issue 1397): its files without hunks, read from the plugin
// by the kept diff's id (card_schema.py DIFF_ID, `cd-` and 16 hex digits) when a file opens.
const card = {
  type: 'diff',
  title: 'Changes',
  diff: { id: 'cd-0123456789abcdef', added: 1, removed: 1, files: [{ path: 'app.ts', status: 'modified', added: 1, removed: 1 }, { path: 'b.ts', added: 0, removed: 0 }] }
}

async function draw(shown: unknown = card) {
  // The component is the renderer's, checked by tsconfig.web.json.
  const path = '../src/renderer/src/components/RichCards.tsx'
  const { DiffCard } = (await import(/* @vite-ignore */ path)) as { DiffCard: (props: { card: unknown }) => null }
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const render = (next: unknown) => act(async () => root.render(createElement(DiffCard, { card: next })))
  await render(shown)
  await act(async () => new Promise(resolve => setTimeout(resolve, 0)))
  const open = async () => {
    const details = host.querySelector('details')!
    await act(async () => {
      details.open = false
      details.dispatchEvent(new Event('toggle'))
      details.open = true
      details.dispatchEvent(new Event('toggle'))
    })
    await act(async () => new Promise(resolve => setTimeout(resolve, 0)))
  }
  return { host, open, render }
}

const oneFile = (id: string) => ({ type: 'diff', diff: { id, added: 1, removed: 1, files: [{ path: 'app.ts', status: 'modified', added: 1, removed: 1 }] } })

describe('a kept diff on the desktop (desktop issue 1397)', () => {
  it('reads its files when one opens, and reads again after a failed read', async () => {
    reads.length = 0
    fails = 1
    const { host, open } = await draw()
    expect(reads).toEqual([])
    await open()
    expect(reads).toEqual(['/api/plugins/conduit_push/boards/diffs?id=cd-0123456789abcdef'])
    expect(host.textContent).toContain('couldn')
    await open()
    expect(reads).toHaveLength(2)
    expect(host.textContent).toContain('new line')
  })

  it('reads a one-file diff at once, the file drawn open, and reads again for another diff in its place', async () => {
    reads.length = 0
    fails = 0
    const { host, render } = await draw(oneFile('cd-0123456789abcdef'))
    expect(reads).toEqual(['/api/plugins/conduit_push/boards/diffs?id=cd-0123456789abcdef'])
    expect(host.textContent).toContain('new line')
    await render(oneFile('cd-fedcba9876543210'))
    await act(async () => new Promise(resolve => setTimeout(resolve, 0)))
    expect(reads.at(-1)).toBe('/api/plugins/conduit_push/boards/diffs?id=cd-fedcba9876543210')
  })
})
