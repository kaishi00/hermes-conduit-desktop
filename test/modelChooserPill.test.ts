// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { expectAccessible } from './axe'

// Comments stripped, so a commented-out rule doesn't count.
const css = readFileSync(join(__dirname, '../src/renderer/src/styles/app.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const rule = (selector: string) => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\>]/g, '\\$&').replace(/\s+/g, '\\s+')
  return [...css.matchAll(new RegExp(`(?:^|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`, 'gm'))].map(m => m[1]).join(';')
}

const components = '../src/renderer/src/components/'
let host: HTMLElement
let root: Root
beforeEach(() => {
  ;(window as unknown as { conduit: unknown }).conduit = new Proxy({ platform: 'linux', theme: 'dark' } as Record<string, unknown>, {
    get: (target, key: string) => (key in target ? target[key] : () => () => {})
  })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const LONG = 'Example Cloud Gateway (Preview)'

describe('A model setting\'s pill with a long provider name', () => {
  it('names the model and the whole provider, the provider kept whole in its tooltip', async () => {
    const { ModelChooser } = (await import(/* @vite-ignore */ `${components}ModelChooser.tsx`)) as { ModelChooser: never }
    act(() =>
      root.render(
        createElement(ModelChooser, {
          value: 'gateway\nclaude-sonnet-4.5',
          onChange: () => {},
          providers: [{ slug: 'gateway', name: LONG, models: ['claude-sonnet-4.5'] }],
          defaultLabel: null,
          label: 'New chats'
        } as never)
      )
    )
    const pill = host.querySelector('.model-chooser-row')!
    expect(pill.querySelector('.model-chooser-title')!.getAttribute('title')).toBe('claude-sonnet-4.5')
    expect(pill.querySelector('.model-chooser-detail')!.getAttribute('title')).toBe(LONG)
    await expectAccessible(host)
  })

  // Models & providers sits in .pset, whose `.pset .meta` lets a caption wrap and overflow; the provider
  // wrapped to three lines over the pill's top and bottom. The pill's rule ties it (two classes each), so it
  // wins only by coming later in the file than every page's `.meta` rule.
  it('keeps the provider on one line inside the pill, winning over the page\'s caption rules', () => {
    expect(rule('.pset .meta')).toMatch(/white-space:\s*normal/)
    const at = (selector: string) => css.search(new RegExp(`(?:^|\\})\\s*${selector.replace(/\./g, '\\.').replace(/\s+/g, '\\s+')}\\s*\\{`, 'm'))
    const pillAt = at('.model-chooser-row .model-chooser-detail')
    for (const page of ['.pset .meta', '.room-settings .meta', '.new-group .meta', '.wake-settings .meta']) {
      expect(at(page), page).toBeGreaterThanOrEqual(0)
      expect(at(page), page).toBeLessThan(pillAt)
    }
    const detail = rule('.model-chooser-row .model-chooser-detail')
    // A percent max-width is a percent of a pill sized to its own text: it clipped even short names.
    expect(detail).not.toMatch(/max-width:\s*\d+%/)
    expect(detail).toMatch(/white-space:\s*nowrap/)
    expect(detail).toMatch(/overflow:\s*hidden/)
    expect(detail).toMatch(/text-overflow:\s*ellipsis/)
    expect(detail).toMatch(/min-width:\s*0/)
    expect(rule('.model-chooser-row')).toMatch(/max-width:\s*min\(340px,\s*100%\)/)
  })
})
