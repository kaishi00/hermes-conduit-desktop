import { describe, expect, it } from 'vitest'

interface Item {
  key: string
  label: string
  items?: () => Item[] | Promise<Item[]>
}
type Row = { id: string; title: string; profile?: string; pinned: boolean }
let chatMenuItems: (row: { pinned?: boolean }, steps: Record<string, unknown>) => Item[]
let projectChatRow: (item: Record<string, unknown>, rows: Row[] | null, listProfile: string | null, fallbackRows?: Row[] | null) => { row: Row; skip: string[] }

async function load() {
  // The node typecheck cannot follow renderer aliases; Vite resolves this renderer boundary.
  const path = '../src/renderer/src/state/chatMenu.ts'
  ;({ chatMenuItems, projectChatRow } = (await import(/* @vite-ignore */ path)) as never)
}

describe('a chat in a Projects page as a menu row (desktop#1172)', () => {
  it('uses the chat list\u2019s row when it holds the chat', async () => {
    await load()
    const listed: Row = { id: 's1', title: 'Listed', profile: 'work', pinned: true }
    const { row, skip } = projectChatRow({ id: 's1', title: 'Fix header', profile: 'work' }, [listed], null)
    expect(row).toBe(listed)
    expect(skip).toEqual([])
  })

  it('a row the list lacks takes the list\u2019s profile when the project names none', async () => {
    await load()
    expect(projectChatRow({ id: 's1', title: 'Fix header' }, [], 'work').row.profile).toBe('work')
    expect(projectChatRow({ id: 's1', title: 'Fix header', profile: 'home' }, [], 'work').row.profile).toBe('home')
  })

  it('does not take another profile\u2019s row of the same id', async () => {
    await load()
    const other: Row = { id: 's1', title: 'Other', profile: 'home', pinned: true }
    expect(projectChatRow({ id: 's1', title: 'Fix header' }, [other], 'work').row.title).toBe('Fix header')
  })

  it('leaves out Pin and Archive when the project\u2019s data does not say, and shows them when it does', async () => {
    await load()
    expect(projectChatRow({ id: 's1', title: 'T' }, [], 'work').skip.sort()).toEqual(['archive', 'pin'])
    const known = projectChatRow({ id: 's1', title: 'T', pinned: true, archived: false }, [], 'work')
    expect(known.skip).toEqual([])
    expect(known.row.pinned).toBe(true)
    expect(projectChatRow({ id: 's1', title: 'T', pinned: false, archived: true }, [], 'work').skip).toEqual(['archive'])
  })
})

describe('the chat list row\u2019s lines in the menu builder', () => {
  const noop = () => {}
  it('puts the opening lines first, and Category and Mark as read where the row has them', async () => {
    await load()
    const labels = chatMenuItems(
      { pinned: false },
      {
        openBeside: noop,
        openInTab: noop,
        openInWindow: { shown: false, open: noop },
        archive: noop,
        pin: noop,
        category: { names: ['Work'], current: 'Work', file: noop, create: noop },
        read: { unread: false, toggle: noop },
        rename: noop,
        remove: noop
      }
    ).map(i => i.label)
    expect(labels).toEqual(['Open Beside', 'Open in New Tab', 'Open in New Window', 'Archive', 'Pin', 'Category', 'Mark as unread', 'Rename', 'Delete'])
  })

  it('names Show Window for a chat that has one, and its Category choices mark the current one', async () => {
    await load()
    const items = chatMenuItems({ pinned: false }, { openInWindow: { shown: true, open: noop }, category: { names: ['Work', 'Home'], current: 'work', file: noop, create: noop } })
    expect(items[0]!.label).toBe('Show Window')
    const choices = await items[1]!.items!()
    expect(choices.map(c => c.label)).toEqual(['✓ Work', 'Home', 'New Category…', 'Remove from Category'])
  })

  it('without those steps (the open chat\u2019s header) none of them appear', async () => {
    await load()
    const labels = chatMenuItems({ pinned: false }, { archive: noop, pin: noop, rename: noop, remove: noop }).map(i => i.label)
    expect(labels).toEqual(['Archive', 'Pin', 'Rename', 'Delete'])
  })

  it('carries the lineage root on a made row, so filing keys a compacted chat as the list does', async () => {
    await load()
    const { row } = projectChatRow({ id: 's2', title: 'T', lineageRoot: 's0' }, [], 'work')
    expect((row as Row & { lineageRoot?: string }).lineageRoot).toBe('s0')
    const projectsPath = '../src/renderer/src/state/projects.ts'
    const { parseChat } = (await import(/* @vite-ignore */ projectsPath)) as { parseChat: (raw: Record<string, unknown>) => { lineageRoot?: string } | null }
    expect(parseChat({ id: 's2', _lineage_root_id: ' s0 ' })?.lineageRoot).toBe('s0')
    expect(parseChat({ id: 's2' })?.lineageRoot).toBeUndefined()
  })

  it('takes the row the list draws first (a voice row), then the raw list\u2019s', async () => {
    await load()
    const drawn: Row = { id: 's1', title: 'Drawn', profile: 'work', pinned: false }
    const raw: Row = { id: 's1', title: 'Raw', profile: 'work', pinned: true }
    expect(projectChatRow({ id: 's1', title: 'P' }, [drawn], 'work', [raw]).row).toBe(drawn)
    expect(projectChatRow({ id: 's1', title: 'P' }, [], 'work', [raw]).row).toBe(raw)
    expect(projectChatRow({ id: 's1', title: 'P' }, null, 'work', null).row.title).toBe('P')
  })
})
