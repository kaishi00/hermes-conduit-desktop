// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { hold, letGo, place } from './pointerDrag'

vi.mock('../src/renderer/src/gateway', () => ({
  gateway: {
    http: async () => ({ ok: true }),
    rpc: async (method: string) => {
      if (method === 'projects.tree')
        return {
          projects: [
            {
              id: 'p_site',
              name: 'Site',
              path: '/work/site',
              session_count: 1,
              is_auto: false,
              lastActive: 2,
              preview_sessions: [{ id: 's1', title: 'Fix header' }]
            },
            {
              id: 'auto',
              name: 'Projet André',
              path: '/work/andre',
              session_count: 1,
              is_auto: true,
              lastActive: 1,
              preview_sessions: [{ id: 's2', title: 'Photo retouche' }]
            }
          ]
        }
      if (method === 'projects.project_sessions') return {}
      return {}
    }
  },
  GatewayError: class extends Error {}
}))

let root: Root | null = null
beforeEach(() => {
  localStorage.clear()
  ;(window as unknown as { conduit: unknown }).conduit = new Proxy({ platform: 'linux' } as Record<string, unknown>, {
    get: (t, k: string) => (k in t ? t[k] : () => () => {})
  })
})
afterEach(() => {
  act(() => root?.unmount())
  root = null
  document.body.innerHTML = ''
})

const settle = () => act(async () => void (await new Promise(r => setTimeout(r, 0))))
const type = (input: HTMLInputElement, text: string) => {
  // React reads the value through its own listener: set the DOM value the way a keystroke would.
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  act(() => {
    setter.call(input, text)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const titles = (host: HTMLElement) => [...host.querySelectorAll('.project-row .row-title')].map(el => el.textContent)
const rightClick = (el: Element) =>
  act(() => void el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 40 })))
const labels = () => [...document.querySelectorAll('[role="menuitem"]')].map(b => b.textContent)
/** Lays the rows out one under the other, as happy-dom lays nothing out: 40 px rows, 4 px apart. */
const placeRows = (host: HTMLElement) => {
  let top = 0
  for (const el of host.querySelectorAll<HTMLElement>('.project-row')) {
    place(el, { left: 0, top, width: 300, height: 40 })
    top += 44
  }
}

async function mount() {
  const path = '../src/renderer/src/components/ProjectsPane.tsx'
  const { ProjectsPane } = (await import(/* @vite-ignore */ path)) as { ProjectsPane: unknown }
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() =>
    root!.render(
      createElement(ProjectsPane as never, {
        profile: null,
        connected: true,
        selectedId: null,
        onSelect: () => {},
        onNewChat: () => {},
        onClose: () => {}
      } as never)
    )
  )
  await settle()
  return host
}

describe('the Projects search field (issue 1424)', () => {
  it('narrows the rows by a project’s name or one of its chats, folded as every search here folds', async () => {
    const host = await mount()
    expect(titles(host)).toEqual(['Site', 'Projet André'])

    const input = host.querySelector('.chatlist-search input') as HTMLInputElement
    expect(input.getAttribute('aria-label')).toBe('Search projects')

    // Accents fold both ways (desktop#399), as the Chats search does.
    type(input, 'andre')
    expect(titles(host)).toEqual(['Projet André'])

    // A chat the project previews matches too, as the phone's Projects search matches preview sessions' titles.
    type(input, 'header')
    expect(titles(host)).toEqual(['Site'])

    // Case folds as well.
    type(input, 'PHOTO')
    expect(titles(host)).toEqual(['Projet André'])

    // Clearing puts every project back.
    const clear = host.querySelector('.chatlist-search-clear') as HTMLButtonElement
    act(() => clear.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    expect(titles(host)).toEqual(['Site', 'Projet André'])
  })

  it('says so when nothing matches, instead of the empty list’s own words', async () => {
    const host = await mount()
    const input = host.querySelector('.chatlist-search input') as HTMLInputElement
    type(input, 'zzz')

    expect(titles(host)).toEqual([])
    const empty = host.querySelector('.chatlist-scroll .empty')
    expect(empty?.textContent).toContain('No Matching Projects')
    expect(empty?.textContent).toContain('Try a different search.')
    // The Projects view's own empty hint is for a list with no projects, not for a lookup that found none.
    expect(host.textContent).not.toContain('Projects you make here or in Hermes Desktop show here.')
  })

  it('turns moves off while it searches, whose rows are a lookup', async () => {
    const host = await mount()
    // Before the search the automatic project offers its own move.
    rightClick(host.querySelectorAll('.project-row')[1]!)
    expect(labels()).toEqual(['Move Earlier'])
    act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })))

    const input = host.querySelector('.chatlist-search input') as HTMLInputElement
    // A query that keeps both rows, so a move would have somewhere to go if the search allowed one.
    type(input, 'e')
    expect(titles(host)).toEqual(['Site', 'Projet André'])
    rightClick(host.querySelectorAll('.project-row')[1]!)
    // A project it can neither rename (Hermes made it from a folder) nor move shows no menu at all.
    expect(labels()).toEqual([])
  })

  it('stops a drag while it searches, so a lookup never writes an order', async () => {
    const host = await mount()
    placeRows(host)
    // Without a query a press lifts the row and a drop moves it: the guard below is the search's, not a broken drag.
    const second = host.querySelectorAll<HTMLElement>('.project-row')[1]!
    await hold(second, 150, 20)
    expect(host.querySelectorAll('.project-row.dragging')).toHaveLength(1)
    await letGo(second, 150, 20)
    await settle()
    expect(titles(host)).toEqual(['Projet André', 'Site'])

    const input = host.querySelector('.chatlist-search input') as HTMLInputElement
    // A query both rows answer, so a drop would have somewhere to put the dragged one.
    type(input, 'e')
    expect(titles(host)).toEqual(['Projet André', 'Site'])

    placeRows(host)
    const row = host.querySelectorAll<HTMLElement>('.project-row')[1]!
    await hold(row, 150, 20)
    // A search's rows are a lookup: the press never lifts one...
    expect(host.querySelectorAll('.project-row.dragging')).toHaveLength(0)
    await letGo(row, 150, 20)
    await settle()
    // ...and a drop writes no order from a subset.
    expect(titles(host)).toEqual(['Projet André', 'Site'])
  })
})
