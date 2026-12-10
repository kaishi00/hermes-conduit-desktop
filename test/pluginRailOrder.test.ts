// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { $pluginRail, arrangePluginPages, loadPluginRail, movePluginPage, nudgePluginPage, setPluginPagePinned, setPluginRail, shownPluginPages } from '../src/renderer/src/plugins/railOrder'
import { parseRailLayout } from '../src/renderer/src/state/railSections'
import { drag, place } from './pointerDrag'

const page = (id: string, path = `/${id}`) => ({ id: `p:${id}`, path, label: id[0]!.toUpperCase() + id.slice(1), codicon: 'book' })
const pages = [page('wiki'), page('tides'), page('audit')]
const ids = (list: { id: string }[]) => list.map(each => each.id)

beforeEach(() => {
  localStorage.clear()
  setPluginRail({ order: [], hidden: [] })
  ;(window as unknown as { conduit: unknown }).conduit = { platform: 'darwin' }
})
afterEach(() => {
  document.body.innerHTML = ''
})

describe("the rail's plugin buttons, in the user's order", () => {
  it('puts placed pages first, then the rest as their plugins gave them, keeping ids of pages not there now', () => {
    const rail = { order: ['p:gone', 'p:audit'], hidden: [] }
    expect(ids(arrangePluginPages(pages, rail))).toEqual(['p:audit', 'p:wiki', 'p:tides'])
    const moved = movePluginPage(rail, ['p:audit', 'p:wiki', 'p:tides'], 'p:tides', 'p:audit', 'before')
    expect(moved.order).toEqual(['p:gone', 'p:tides', 'p:audit', 'p:wiki'])
  })

  it('keeps an unpinned page in its slot when the others move', () => {
    const rail = { order: ['p:wiki', 'p:tides', 'p:audit'], hidden: ['p:tides'] }
    const moved = movePluginPage(rail, ['p:wiki', 'p:tides', 'p:audit'], 'p:wiki', 'p:audit', 'after')
    expect(moved.order).toEqual(['p:tides', 'p:audit', 'p:wiki'])
    expect(ids(arrangePluginPages(pages, setPluginPagePinned(moved, 'p:tides', true)))).toEqual(['p:tides', 'p:audit', 'p:wiki'])
  })

  it('keeps the same rail for a move that changes nothing, so nothing is stored again', () => {
    const rail = { order: ['p:wiki', 'p:tides', 'p:audit'], hidden: [] }
    expect(movePluginPage(rail, ids(pages), 'p:wiki', 'p:tides', 'before')).toBe(rail)
  })

  it('moves one step with Move up and Move down, and not past either end', () => {
    const rail = { order: [], hidden: [] }
    const shown = ids(pages)
    expect(ids(arrangePluginPages(pages, nudgePluginPage(rail, shown, shown, 'p:tides', -1)))).toEqual(['p:tides', 'p:wiki', 'p:audit'])
    expect(nudgePluginPage(rail, shown, shown, 'p:wiki', -1)).toBe(rail)
    expect(nudgePluginPage(rail, shown, shown, 'p:audit', 1)).toBe(rail)
  })

  it('hides an unpinned page, unless it is open, and pins it back', () => {
    const rail = setPluginPagePinned({ order: [], hidden: [] }, 'p:tides', false)
    expect(ids(shownPluginPages(pages, rail))).toEqual(['p:wiki', 'p:audit'])
    expect(ids(shownPluginPages(pages, rail, each => each.path === '/tides'))).toEqual(['p:wiki', 'p:tides', 'p:audit'])
    expect(setPluginPagePinned(rail, 'p:tides', true).hidden).toEqual([])
  })

  it('keeps the order and the unpinned pages across a restart', () => {
    setPluginRail({ order: ['p:audit'], hidden: ['p:wiki'] })
    expect(JSON.parse(localStorage.getItem('conduit.pluginRail')!)).toEqual({ order: ['p:audit'], hidden: ['p:wiki'] })
    localStorage.setItem('conduit.pluginRail', JSON.stringify({ order: ['p:audit'], hidden: ['p:wiki'] }))
    expect(loadPluginRail()).toEqual({ order: ['p:audit'], hidden: ['p:wiki'] })
    localStorage.setItem('conduit.pluginRail', JSON.stringify({ order: ['p:audit', 7, null], hidden: 'p:wiki' }))
    expect(loadPluginRail()).toEqual({ order: ['p:audit'], hidden: [] })
    localStorage.setItem('conduit.pluginRail', '{not json')
    expect(loadPluginRail()).toEqual({ order: [], hidden: [] })
    setPluginRail({ order: [], hidden: [] })
    expect(localStorage.getItem('conduit.pluginRail')).toBeNull()
  })
})

describe('the rail drawing them', () => {
  async function rail(activePluginPath: string | null = null, pluginPages = pages) {
    const path = '../src/renderer/src/components/SectionRail.tsx'
    const { SectionRail } = (await import(/* @vite-ignore */ path)) as { SectionRail: unknown }
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    const draw = () =>
      act(() =>
        root.render(
          createElement(SectionRail as never, {
            layout: parseRailLayout(undefined),
            activeSection: 'chats',
            settingsSelected: false,
            showSidebarButton: false,
            onShowSidebar: () => {},
            pulseUnseen: 0,
            needsCount: 0,
            onSelect: () => {},
            onSettings: () => {},
            onChangeLayout: () => {},
            pluginPages,
            activePluginPath
          } as never)
        )
      )
    draw()
    const buttons = () => [...host.querySelectorAll<HTMLButtonElement>('[data-plugin-id]')]
    return { host, root, draw, buttons }
  }
  const menuOn = (element: Element) =>
    act(() => void element.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 20, clientY: 120 })))
  const pick = (host: HTMLElement, label: string) => {
    const item = [...host.querySelectorAll<HTMLButtonElement>('.rail-menu button')].find(each => each.textContent?.trim() === label)!
    act(() => item.click())
  }

  it("unpins a page from its button's menu and pins it back from the rail's list, which names every plugin page", async () => {
    const { host, root, buttons } = await rail()
    menuOn(buttons()[1]!)
    pick(host, 'Unpin Tides')
    expect(buttons().map(each => each.title)).toEqual(['Wiki', 'Audit'])
    expect($pluginRail.get().hidden).toEqual(['p:tides'])
    menuOn(buttons()[0]!)
    const listed = [...host.querySelectorAll('.rail-menu [role="menuitemcheckbox"]')].map(each => `${each.textContent?.trim()} ${each.getAttribute('aria-checked')}`)
    expect(listed).toContain('Tides false')
    pick(host, 'Tides')
    expect(buttons().map(each => each.title)).toEqual(['Wiki', 'Tides', 'Audit'])
    act(() => root.unmount())
  })

  it('moves a page with Move down, and by a drag among the plugin buttons', async () => {
    const { host, root, buttons } = await rail()
    menuOn(buttons()[0]!)
    pick(host, 'Move down')
    expect(buttons().map(each => each.title)).toEqual(['Tides', 'Wiki', 'Audit'])
    buttons().forEach((button, at) => place(button, { left: 0, top: 500 + at * 54, width: 44, height: 44 }))
    await drag(buttons()[2]!, 22, 510)
    expect(buttons().map(each => each.title)).toEqual(['Audit', 'Tides', 'Wiki'])
    act(() => root.unmount())
  })

  it('marks only the closest page open when paths nest, and an unpinned outer page stays off the rail', async () => {
    setPluginRail({ order: [], hidden: ['p:wiki'] })
    const { root, buttons } = await rail('/wiki/page/2', [page('wiki'), page('wikipage', '/wiki/page')])
    expect(buttons().map(each => each.title)).toEqual(['Wikipage'])
    expect(buttons()[0]!.getAttribute('aria-current')).toBe('page')
    act(() => root.unmount())
  })

  it('keeps an unpinned page on the rail while it is open', async () => {
    setPluginRail({ order: [], hidden: ['p:audit'] })
    const { root, buttons } = await rail('/audit/today')
    expect(buttons().map(each => each.title)).toEqual(['Wiki', 'Tides', 'Audit'])
    act(() => root.unmount())
  })
})
