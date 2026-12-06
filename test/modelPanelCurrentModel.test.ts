// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { act } from 'react'
import { settle } from './hookHarness'
import { installConduitMock, panel } from './modelPanelHarness'

const plugin = 'antigravity-subscription-directsdk'
const gemini = { slug: 'gemini', name: 'Gemini', models: ['gemini-4-hydrogen'] }

type Answer = (method: string, params: Record<string, unknown>) => Promise<unknown>

/** The panel for a chat on the plugin provider, over how `model.options` answers. */
async function panelOver(answer: Answer, chat: Record<string, unknown> = {}) {
  installConduitMock()
  ;(window as unknown as { conduit: { rpcOutcome: Answer } }).conduit.rpcOutcome = answer
  return panel({ model: 'gemini-3.8-flash', provider: plugin, ...chat })
}

const answeredWith = (providers: unknown[]): Answer => async () => ({ ok: true, result: { providers } })

async function allProviders(host: HTMLElement) {
  await act(async () => host.querySelector<HTMLButtonElement>('.model-all-providers')!.click())
  await settle()
}

/** Each provider section: its name, then its rows' model and whether they're checked. */
const sections = (host: HTMLElement) =>
  [...host.querySelectorAll('.provider-section')].map(section => [
    section.querySelector('.provider-header-name')?.textContent,
    [...section.querySelectorAll('.pick-row')].map(row => `${row.querySelector('.pick-row-name')?.textContent}:${row.getAttribute('aria-pressed')}`)
  ])

const checkedRows = (host: HTMLElement) => [...host.querySelectorAll<HTMLElement>('.pick-row[aria-pressed="true"]')]

describe("the Model panel's row for the chat's model (desktop#1392)", () => {
  it('lists a provider Hermes left out with the model the chat runs on, checked', async () => {
    const { host, unmount } = await panelOver(answeredWith([gemini]))
    await allProviders(host)
    // The provider in use opens first, as any other does.
    expect(sections(host)).toEqual([
      [plugin, ['gemini-3.8-flash:true']],
      ['Gemini', []]
    ])
    unmount()
  })

  it('seeds a provider Hermes lists empty, with no empty-catalog note beside it', async () => {
    const { host, unmount } = await panelOver(answeredWith([{ slug: plugin, name: 'Antigravity Subscription DirectSDK', models: [] }]))
    expect(host.textContent).not.toContain('No models are available from this gateway.')
    await allProviders(host)
    expect(sections(host)).toEqual([['Antigravity Subscription DirectSDK', ['gemini-3.8-flash:true']]])
    expect(host.textContent).not.toContain('No models are available from this gateway.')
    unmount()
  })

  it('finds it in the search, naming its provider', async () => {
    const { host, unmount } = await panelOver(answeredWith([gemini]))
    const input = host.querySelector<HTMLInputElement>('input[type="search"]')!
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    await act(async () => {
      set.call(input, 'flash')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(checkedRows(host)).toHaveLength(1)
    expect(checkedRows(host)[0]?.querySelector('.pick-row-name')?.textContent).toBe('gemini-3.8-flash')
    expect(checkedRows(host)[0]?.querySelector('.pick-row-provider')?.textContent).toContain(plugin)
    unmount()
  })

  it('shows it from the first frame, unpickable until Hermes answers, and keeps it when the read fails', async () => {
    let fail!: (error: unknown) => void
    const { host, unmount } = await panelOver(() => new Promise((_, reject) => (fail = reject)))
    expect(host.textContent).not.toContain('Loading…')
    await allProviders(host)
    expect(sections(host)).toEqual([[plugin, ['gemini-3.8-flash:true']]])
    expect(host.querySelector<HTMLButtonElement>('.pick-row')!.disabled).toBe(true)
    await act(async () => fail(new Error('gone')))
    await settle()
    expect(sections(host)).toEqual([[plugin, ['gemini-3.8-flash:true']]])
    expect(host.textContent).toContain('Could not load models.')
    expect(host.querySelector<HTMLButtonElement>('.pick-row')!.disabled).toBe(true)
    unmount()
  })

  it('checks the row when the session names the provider by an alias or in another case', async () => {
    // A row is keyed by its slug, so the session's spelling is read through the catalog's.
    const aliased = await panelOver(
      answeredWith([{ slug: plugin, name: 'Antigravity Subscription DirectSDK', aliases: ['antigravity-direct'], models: [] }]),
      { provider: ' Antigravity-Direct ' }
    )
    await allProviders(aliased.host)
    expect(sections(aliased.host)).toEqual([['Antigravity Subscription DirectSDK', ['gemini-3.8-flash:true']]])
    aliased.unmount()

    const cased = await panelOver(answeredWith([gemini]), { model: 'gemini-4-hydrogen', provider: 'GEMINI' })
    await allProviders(cased.host)
    expect(sections(cased.host)).toEqual([['Gemini', ['gemini-4-hydrogen:true']]])
    cased.unmount()
  })

  it('checks the row when the model id comes padded', async () => {
    const { host, unmount } = await panelOver(answeredWith([]), { model: ' gemini-3.8-flash ' })
    await allProviders(host)
    expect(sections(host)).toEqual([[plugin, ['gemini-3.8-flash:true']]])
    unmount()
  })

  it('keeps a provider Edit hid hidden', async () => {
    installConduitMock()
    localStorage.setItem('conduit.modelVisibility.', JSON.stringify({ hiddenProviders: [plugin], hiddenModels: [] }))
    ;(window as unknown as { conduit: { rpcOutcome: Answer } }).conduit.rpcOutcome = answeredWith([])
    const { host, unmount } = await panel({ model: 'gemini-3.8-flash', provider: plugin })
    await allProviders(host)
    expect(sections(host)).toEqual([])
    unmount()
  })
})
