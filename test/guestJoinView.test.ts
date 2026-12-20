// @vitest-environment happy-dom
/**
 * The join card: a double-click on Join sends one join, not two (the second used to read as a
 * network failure from the joining guard).
 */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it } from 'vitest'
import { settle } from './hookHarness'

const joins: string[] = []
let joinAnswer: () => Promise<unknown> = async () => ({ ok: false, code: 'joining' })

;(window as unknown as { conduit: unknown }).conduit = {
  guest: {
    available: async () => true,
    readInvite: async () => ({ ownerName: 'Eric', bots: [{ id: 'furina', name: 'Furina' }], expired: false, alreadyJoined: false }),
    join: (text: string) => { joins.push(text); return joinAnswer() },
  },
}

const joinPath = '../src/renderer/src/components/guest/GuestJoin.tsx'

describe('guest join card', () => {
  it('a double-clicked Join sends one join', async () => {
    const { GuestJoin } = await import(/* @vite-ignore */ joinPath) as { GuestJoin: never }
    let finish: ((value: unknown) => void) | null = null
    joinAnswer = () => new Promise((resolve) => { finish = resolve })
    const joined: unknown[] = []
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    await act(async () => root.render(createElement(GuestJoin, { initialText: 'invite text', onJoined: (owner: unknown) => joined.push(owner) } as never)))
    await settle()
    const button = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Join') as HTMLButtonElement
    expect(button).toBeTruthy()
    await act(async () => {
      button.click()
      button.click()
    })
    await settle()
    expect(joins).toHaveLength(1)
    const owner = { inbox: 'i_eric', ownerName: 'Eric', bots: [], joined: true }
    await act(async () => finish!({ ok: true, value: owner }))
    await settle()
    expect(joined).toEqual([owner])
    act(() => root.unmount())
  })
})
