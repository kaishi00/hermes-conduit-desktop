// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { renderHook, settle } from './hookHarness'

type Pet = { enabled: boolean; slug?: string } | null
type Hook = (props: { host?: string; profile: string }) => Pet

async function load(): Promise<Hook> {
  const pets = await import('../src/renderer/src/state/pets')
  const path = '../src/renderer/src/components/PetWindow.tsx'
  const mod = (await import(/* @vite-ignore */ path)) as { usePetWindowHost: (host: string | undefined) => void }
  return ({ host, profile }) => {
    mod.usePetWindowHost(host)
    return pets.usePet(profile)
  }
}

function stubGateway(shown: () => string, calls: string[]) {
  ;(window as unknown as { conduit: unknown }).conduit = {
    rpcOutcome: async (method: string) => {
      calls.push(method)
      const slug = shown() === 'a' ? 'cat-a' : 'cat-b'
      return { ok: true, result: { enabled: true, slug, spritesheetRevision: 'r1', spritesheetBase64: `sheet-${slug}`, frameW: 32, frameH: 32 } }
    }
  }
}

describe('a popped-out pet window when another dashboard is shown', () => {
  afterEach(async () => {
    const { forgetPets } = await import('../src/renderer/src/state/pets')
    forgetPets()
  })

  it('forgets the shown host’s pet and reads the new dashboard’s at once, without the 2-minute recheck', async () => {
    let shown = 'a'
    const calls: string[] = []
    stubGateway(() => shown, calls)
    const usePetOn = await load()
    const hook = renderHook(usePetOn, { host: 'https://a.example', profile: 'default' })
    try {
      await settle()
      expect(hook.result()?.slug).toBe('cat-a')
      shown = 'b'
      hook.rerender({ host: 'https://b.example', profile: 'default' })
      await settle()
      expect(hook.result()?.slug).toBe('cat-b')
    } finally {
      hook.unmount()
    }
  })

  it('keeps its pet when the same dashboard is named again', async () => {
    const calls: string[] = []
    stubGateway(() => 'a', calls)
    const usePetOn = await load()
    const hook = renderHook(usePetOn, { host: 'https://a.example', profile: 'default' })
    try {
      await settle()
      expect(hook.result()?.slug).toBe('cat-a')
      const readSoFar = calls.length
      hook.rerender({ host: 'https://a.example', profile: 'default' })
      await settle()
      expect(hook.result()?.slug).toBe('cat-a')
      expect(calls.length).toBe(readSoFar)
    } finally {
      hook.unmount()
    }
  })
})
