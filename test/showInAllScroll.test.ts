// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/renderer/src/gateway', () => ({
  gateway: { http: async () => ({ ok: true }) },
  GatewayError: class extends Error {}
}))

const css = readFileSync(join(__dirname, '../src/renderer/src/styles/app.css'), 'utf8').replace(/\r\n/g, '\n')

function rule(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = css.match(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`))
  expect(match, `missing CSS rule ${selector}`).not.toBeNull()
  return match![1]
}

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  localStorage.clear()
  ;(window as unknown as { conduit: unknown }).conduit = new Proxy(
    { platform: 'linux' } as Record<string, unknown>,
    { get: (target, key: string) => (key in target ? target[key] : () => () => {}) }
  )
})

describe('Show in All popover scrolling (hermes-conduit#3907)', () => {
  it('bounds the popover height and scrolls the profile list without shrinking rows or chrome', () => {
    const popover = rule('.show-in-all')
    expect(popover).toMatch(/max-height:\s*calc\(100% - 16px\)/)

    const list = rule('.show-in-all-list')
    expect(list).toMatch(/flex:\s*1 1 auto/)
    expect(list).toMatch(/min-height:\s*0/)
    expect(list).toMatch(/overflow-y:\s*auto/)
    expect(list).toMatch(/overflow-x:\s*hidden/)

    expect(rule('.show-in-all > strong,\n.show-in-all > .meta')).toMatch(/flex:\s*none/)
    expect(rule('.show-in-all-row')).toMatch(/flex:\s*none/)
    expect(rule('.show-in-all .show-in-all-list::-webkit-scrollbar-track')).toMatch(/margin-block:\s*0/)
  })

  it('places profile checkboxes in the scrollable list while keeping the heading and Group by profile outside it', async () => {
    const path = '../src/renderer/src/components/ChatList.tsx'
    const { ChatList } = (await import(/* @vite-ignore */ path)) as { ChatList: unknown }
    const bots = Array.from({ length: 24 }, (_, i) => ({
      name: `profile-${i + 1}`,
      title: `Profile ${i + 1}`,
      hasAvatar: false
    }))
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    act(() =>
      root.render(
        createElement(ChatList as never, {
          rows: [{ id: 'a', title: 'Alpha', activeAt: Date.now(), pinned: false, profile: 'profile-1' }],
          error: null,
          selectedId: null,
          runningIds: new Set<string>(),
          onSelect: () => {},
          onNewChat: () => {},
          bots,
          profile: null,
          onProfile: () => {}
        } as never)
      )
    )

    const allButton = host.querySelector('.profile-column-all') as HTMLButtonElement
    expect(allButton).not.toBeNull()
    act(() => allButton.click())

    const dialog = host.querySelector('.show-in-all[role="dialog"]') as HTMLElement
    expect(dialog).not.toBeNull()

    const list = dialog.querySelector('.show-in-all-list') as HTMLElement
    expect(list).not.toBeNull()
    const profileRows = list.querySelectorAll('.show-in-all-row')
    expect(profileRows).toHaveLength(24)

    const heading = dialog.querySelector(':scope > strong') as HTMLElement
    const meta = dialog.querySelector(':scope > .meta') as HTMLElement
    expect(heading).not.toBeNull()
    expect(meta).not.toBeNull()
    expect(list.contains(heading)).toBe(false)
    expect(list.contains(meta)).toBe(false)

    const groupRow = dialog.querySelector(':scope > .show-in-all-row.group') as HTMLElement
    expect(groupRow).not.toBeNull()
    expect(list.contains(groupRow)).toBe(false)

    // Unchecking a profile updates selection and leaves it reachable via the scrollable list.
    const lastCheckbox = profileRows[23].querySelector('input[type="checkbox"]') as HTMLInputElement
    expect(lastCheckbox.checked).toBe(true)
    act(() => lastCheckbox.click())
    expect(lastCheckbox.checked).toBe(false)

    act(() => root.unmount())
    host.remove()
  })
})
