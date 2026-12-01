// @vitest-environment happy-dom
import { act, createElement, type ComponentType } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { settle } from './hookHarness'

vi.mock('../src/renderer/src/gateway', () => ({ gateway: { http: vi.fn(), rpc: vi.fn() } }))
const { gateway } = await import('../src/renderer/src/gateway')
const http = gateway.http as unknown as ReturnType<typeof vi.fn>

let BotHolds: ComponentType<{ bot: string; botName: string }>
let BotDirectoryPage: ComponentType<{ profile?: string; onBack: () => void }>

beforeAll(async () => {
  Object.assign(window, {
    conduit: new Proxy({ platform: 'linux' } as Record<string, unknown>, { get: (t, k: string) => (k in t ? t[k] : () => () => {}) })
  })
  // Paths the node typecheck doesn't follow: the components are the renderer's, checked by tsconfig.web.json.
  const holds = '../src/renderer/src/components/BotHolds.tsx'
  const page = '../src/renderer/src/components/BotDirectoryPage.tsx'
  ;({ BotHolds } = (await import(/* @vite-ignore */ holds)) as { BotHolds: typeof BotHolds })
  ;({ BotDirectoryPage } = (await import(/* @vite-ignore */ page)) as { BotDirectoryPage: typeof BotDirectoryPage })
})

const bots = [
  { profile: 'furina', name: 'Furina' },
  { profile: 'zhongli', name: 'Zhongli' },
  { profile: 'nahida', name: 'Nahida' }
]

async function draw(element: ReturnType<typeof createElement>) {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  act(() => root.render(element))
  await settle()
  return { host, done: () => (act(() => root.unmount()), host.remove()) }
}

const checked = (host: HTMLElement) =>
  [...host.querySelectorAll<HTMLLabelElement>('.bot-hold-check')].filter(l => l.querySelector('input')?.checked).map(l => l.textContent)

describe('a saved Selected bots list opens again from Change', () => {
  beforeEach(() => http.mockReset())

  it("in a bot's Holds, seeded with the bots that find it, the bot itself left out", async () => {
    http.mockResolvedValue({
      ok: true,
      limit: 60,
      bots,
      entries: [
        {
          id: 'e1',
          title: 'Router manual',
          category: 'documents',
          confirmed_at: 1_700_000_000,
          visibility: { level: 'selected', own: 'selected', bots: ['furina', 'zhongli'] }
        }
      ]
    })
    const { host, done } = await draw(createElement(BotHolds, { bot: 'furina', botName: 'Furina' }))
    expect(host.querySelector('.bot-hold-check')).toBeNull()
    const change = host.querySelector<HTMLButtonElement>('button[aria-label^="Change"]')!
    act(() => change.click())
    expect(checked(host)).toEqual(['Zhongli'])
    expect(host.querySelector('button[aria-label^="Change"]')).toBeNull()
    done()
  })

  it('in Settings, seeded with the category’s bots', async () => {
    http.mockResolvedValue({ ok: true, bots, categories: [{ category: 'health', sensitive: true, level: 'selected', bots: ['nahida'] }] })
    const { host, done } = await draw(createElement(BotDirectoryPage, { onBack: () => {} }))
    act(() => host.querySelector<HTMLButtonElement>('button[aria-label^="Change"]')!.click())
    expect(checked(host)).toEqual(['Nahida'])
    done()
  })

  it('shows no Change for an entry that follows its category', async () => {
    http.mockResolvedValue({
      ok: true,
      limit: 60,
      bots,
      entries: [{ id: 'e1', title: 'Router manual', category: 'documents', visibility: { level: 'selected', own: 'category', bots: ['zhongli'] } }]
    })
    const { host, done } = await draw(createElement(BotHolds, { bot: 'furina', botName: 'Furina' }))
    expect(host.querySelector('button[aria-label^="Change"]')).toBeNull()
    done()
  })
})
