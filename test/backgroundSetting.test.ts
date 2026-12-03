// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BACKGROUND_KEY, readBackground } from '../src/renderer/src/state/background'
import { searchSettings, settingsIndex } from '../src/renderer/src/state/settingsIndex'
import { expectAccessible } from './axe'

// Keep the renderer imports out of the Node typecheck, as in botsHomeRender.test.ts.
const components = '../src/renderer/src/components/'
const load = async (name: string) => ((await import(/* @vite-ignore */ `${components}${name}.tsx`)) as Record<string, unknown>)[name]!

let host: HTMLElement
let root: Root

/** window.conduit as the app has it: `extra` are the members under test, and a member it lacks is not "in" it, as in the website demo. */
const setConduit = (extra: Record<string, unknown>) => {
  ;(window as unknown as { conduit: unknown }).conduit = new Proxy({ platform: 'linux', theme: 'dark', ...extra } as Record<string, unknown>, {
    get: (target, key: string) => (key in target ? target[key] : () => () => {})
  })
}

beforeEach(() => {
  localStorage.clear()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const draw = async (dark = true) => {
  const BackgroundSetting = await load('BackgroundSetting')
  act(() => root.render(createElement(BackgroundSetting as never, { dark } as never)))
}
const button = (name: string) => [...host.querySelectorAll('button')].find(b => b.textContent?.trim().startsWith(name))
const click = (name: string) =>
  act(() => {
    const found = button(name)
    if (!found) throw new Error(`no button ${name}`)
    found.click()
  })
const type = (input: HTMLInputElement, value: string) =>
  act(() => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    set.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
const hexField = (label: string) => host.querySelector<HTMLInputElement>(`input[aria-label="Hex code for ${label}"]`)!
const kinds = () => [...host.querySelectorAll('.bg-head .segmented button')].map(b => b.textContent)

describe('Settings > Appearance > Background', () => {
  it('starts on the glow, the look Conduit has always had, and keeps nothing', async () => {
    setConduit({})
    await draw()
    expect(host.querySelector('[data-setting="appearance.background"]')?.textContent).toBe('Window background')
    expect(host.textContent).toContain('This computer only')
    expect(button('Glow')!.getAttribute('aria-pressed')).toBe('true')
    expect(host.textContent).toContain('Glow in the profile’s color')
    expect(host.querySelector('.bg-read')).toBeNull()
    expect(localStorage.getItem(BACKGROUND_KEY)).toBeNull()
    await expectAccessible(host)
  })

  it('offers a picture where there is a file dialog, and not where there is none', async () => {
    setConduit({ pickBackground: async () => ({ ok: false, reason: 'cancelled' }) })
    await draw()
    expect(kinds()).toEqual(['Glow', 'Image', 'Solid', 'Gradient'])
    act(() => root.unmount())
    root = createRoot(host)
    // The website demo's bridge answers every other member with a stub, but has no pickBackground of its own.
    setConduit({})
    await draw()
    expect(kinds()).toEqual(['Glow', 'Solid', 'Gradient'])
  })

  it('shows Easy to read for a solid that reads, and keeps each mode’s own pick', async () => {
    setConduit({})
    await draw()
    click('Solid')
    expect(host.querySelector('.bg-read.ok')?.textContent).toContain('Easy to read')
    expect(button('Use a safer shade')).toBeUndefined()
    expect(readBackground().kind).toBe('solid')
    click('Light mode')
    type(hexField('Color'), '#FFFFFF')
    const kept = readBackground()
    expect(kept.solid.light.color).toBe('#FFFFFF')
    expect(kept.solid.dark.color).toBe('#1D2540')
    await expectAccessible(host)
  })

  it('warns in amber, offers a safer shade and Apply anyway, and never asks twice', async () => {
    setConduit({})
    await draw()
    click('Solid')
    type(hexField('Color'), '#5A6AC9')
    expect(host.querySelector('.bg-read.amber')?.textContent).toContain('Harder to read')
    expect(host.textContent).toContain('Shown in the preview only until you choose.')
    expect(button('Use a safer shade')).toBeDefined()
    expect(readBackground().solid.dark.acceptedLowContrast).toBe(false)
    click('Apply anyway')
    expect(readBackground().solid.dark).toEqual({ color: '#5A6AC9', acceptedLowContrast: true })
    expect(host.textContent).toContain('Applied as you picked it.')
    // The warning stays, with the way to a safer shade, and nothing pops up.
    expect(host.querySelector('.bg-read.amber')).not.toBeNull()
    expect(button('Use a safer shade')).toBeDefined()
    expect(button('Apply anyway')).toBeUndefined()
    expect(document.querySelector('[role="dialog"], [role="alertdialog"]')).toBeNull()
    await expectAccessible(host)
    type(hexField('Color'), '#5A6ACA')
    expect(readBackground().solid.dark.acceptedLowContrast).toBe(false)
  })

  it('goes red under 3:1 with its caption; a safer shade shows the ratio it reaches, and applies it', async () => {
    setConduit({})
    await draw()
    click('Solid')
    type(hexField('Color'), '#FFFFFF')
    expect(host.querySelector('.bg-read.red')?.textContent).toContain('Too hard to read')
    expect(host.textContent).toContain('Text may be hard or impossible to read.')
    const shown = /→ (\d+\.\d) : 1/.exec(host.querySelector('.bg-safer')!.textContent!)!
    expect(Number(shown[1])).toBeGreaterThanOrEqual(4.5)
    click('Use a safer shade')
    expect(host.querySelector('.bg-read.ok')).not.toBeNull()
    expect(readBackground().solid.dark.color).not.toBe('#FFFFFF')
    expect(readBackground().solid.dark.acceptedLowContrast).toBe(false)
  })

  it('offers gradient presets, a swap and an angle', async () => {
    setConduit({})
    await draw()
    click('Gradient')
    expect(host.querySelectorAll('.bg-preset')).toHaveLength(5)
    click('Forest')
    expect(readBackground().gradient.dark).toMatchObject({ from: '#14301F', to: '#2B4A2E' })
    click('Swap')
    expect(readBackground().gradient.dark).toMatchObject({ from: '#2B4A2E', to: '#14301F' })
    type(host.querySelector<HTMLInputElement>('input[type="range"][max="360"]')!, '45')
    expect(readBackground().gradient.dark.angle).toBe(45)
    await expectAccessible(host)
  })

  it('picks a picture through the main process, then dims and removes it', async () => {
    const remove = vi.fn(async () => undefined)
    setConduit({
      pickBackground: async () => ({ ok: true, name: 'hills.jpg', width: 2560, height: 1440, bright: '#F8E0B0', dark: '#20103A', version: 9 }),
      removeBackground: remove
    })
    await draw()
    click('Image')
    expect(host.textContent).toContain('No picture chosen yet.')
    await act(async () => button('Choose Picture…')!.click())
    expect(host.textContent).toContain('hills.jpg · 2560 × 1440')
    expect(readBackground().picture).toMatchObject({ v: 9, name: 'hills.jpg', dim: 70 })
    const dim = host.querySelector<HTMLInputElement>('input[type="range"][min="30"]')!
    expect(dim.max).toBe('90')
    type(dim, '30')
    expect(readBackground().picture.dim).toBe(30)
    expect(host.querySelector('.bg-read.ok')).toBeNull()
    click('Dim to')
    expect(readBackground().picture.dim).toBeGreaterThan(30)
    expect(host.querySelector('.bg-read.ok')).not.toBeNull()
    await expectAccessible(host)
    await act(async () => button('Remove')!.click())
    expect(remove).toHaveBeenCalled()
    expect(readBackground().picture.v).toBe(0)
  })

  it('says why a file was turned away', async () => {
    setConduit({ pickBackground: async () => ({ ok: false, reason: 'size' }) })
    await draw()
    click('Image')
    await act(async () => button('Choose Picture…')!.click())
    expect(host.textContent).toContain('That picture is over 20 MB.')
  })

  it('follows a change made in another window', async () => {
    setConduit({})
    await draw()
    expect(button('Glow')!.getAttribute('aria-pressed')).toBe('true')
    localStorage.setItem(BACKGROUND_KEY, JSON.stringify({ kind: 'gradient' }))
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: BACKGROUND_KEY }))
    })
    expect(button('Gradient')!.getAttribute('aria-pressed')).toBe('true')
  })
})

describe('the Appearance page and Settings search', () => {
  it('draws the Background section among Appearance’s own, after Theme', async () => {
    setConduit({})
    const AppearancePage = await load('AppearancePage')
    act(() => root.render(createElement(AppearancePage as never, { host: '', onBack: () => {} } as never)))
    const ids = [...host.querySelectorAll('[data-setting]')].map(el => el.getAttribute('data-setting'))
    expect(ids.indexOf('appearance.background')).toBeGreaterThan(ids.indexOf('appearance.theme'))
    expect(ids.indexOf('appearance.background')).toBeLessThan(ids.indexOf('appearance.accent'))
    await expectAccessible(host)
  })

  it('is found by Settings search under the words people use', () => {
    const index = settingsIndex()
    for (const query of ['background', 'wallpaper', 'gradient', 'solid', 'picture', 'blur']) {
      expect(searchSettings(index, query).map(e => e.id), query).toContain('appearance.background')
    }
    expect(index.find(e => e.id === 'appearance.background')?.page).toBe('appearance')
  })
})
