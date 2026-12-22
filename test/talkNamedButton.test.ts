import { describe, expect, it, vi } from 'vitest'
import { Executor, type DriverClient } from '../src/main/pcExecutor'
import { runTalk } from '../src/main/talkClick'
import type { ToolResult } from '../src/main/pcDriver'

const box = { x: 140, y: 160, width: 120, height: 32 }
const window = { app_name: 'Fixture app', title: 'Player', pid: 43, window_id: 72, is_on_screen: true, z_index: 200, bounds: { x: 100, y: 100, width: 600, height: 400 } }
const button = { element_index: 7, role: 'AXButton', title: 'Play preview', label: 'Play preview', enabled: true, actions: ['AXPress'], frame: box }
class Driver implements DriverClient {
  window = { ...window }
  rows: Record<string, unknown>[] = [{ ...button }]
  truncated = false
  position: number | null = 200
  snapshots = 0
  refused = false
  missingTitle = false
  windowsRead = 0
  promoteDuringSecondSnapshot = false
  newTopVisible = false
  onWindowRead?: (count: number) => void
  calls: { name: string; args: Record<string, unknown> }[] = []
  async callTool(name: string, args: Record<string, unknown>): Promise<ToolResult> {
    this.calls.push({ name, args })
    if (name === 'list_windows') {
      this.windowsRead++
      this.onWindowRead?.(this.windowsRead)
      const windows = [{ ...this.window, z_index: this.position }]
      if (this.newTopVisible) windows.push({ ...this.window, window_id: 73, title: 'New front window', z_index: 201 })
      return { structuredContent: { windows } }
    }
    if (name === 'get_window_state') {
      const snapshot = 's' + String(++this.snapshots).padStart(8, '0')
      if (this.promoteDuringSecondSnapshot && this.snapshots === 2) this.newTopVisible = true
      return { structuredContent: {
        pid: this.window.pid, window_id: this.window.window_id, app_name: this.window.app_name,
        ...(this.missingTitle ? {} : { window_title: this.window.title }), snapshot_id: snapshot, truncated: this.truncated,
        elements: this.rows.map(row => ({ element_token: snapshot + ':' + row.element_index, ...row }))
      } }
    }
    if (name === 'click') return { structuredContent: { effect: this.refused ? 'refused' : 'unverifiable' } }
    throw new Error('Unexpected driver request: ' + name)
  }
  inputs() { return this.calls.filter(c => c.name === 'click') }
}

const deps = (driver: Driver, mode: 'dry-run' | 'live' = 'live', overrides: Partial<Parameters<typeof runTalk>[1]> = {}) => ({
  executor: new Executor(driver, 'darwin'), session: 'fixture-talk', app: window.app_name,
  mode, platform: 'darwin' as const, ...overrides
})
const input = 'click Play preview'

describe('local named buttons from Talk', () => {
  it('previews one exact named button using only a window list and an AX read', async () => {
    const driver = new Driver()
    const run = await runTalk(input, deps(driver, 'dry-run'))
    expect(run).toMatchObject({ route: 'instant', mode: 'dry-run', app: 'Fixture app', ok: true })
    expect(run.steps[0]).toMatchObject({ verdict: 'confirm', ran: false, action: { action: 'talk_named_button' } })
    expect(run.message).toContain('Play preview')
    expect(driver.calls.map(x => x.name)).toEqual(['list_windows', 'get_window_state'])
    expect(driver.calls[1]?.args).toMatchObject({ include_screenshot: false, tree_format: 'elements', pid: 43, window_id: 72 })
    expect(JSON.stringify(run)).not.toMatch(/s00000001:7/)
  })

  it('always asks and sends exactly the freshly recaptured native token, without coordinates, screenshot, or retry', async () => {
    const driver = new Driver()
    const confirm = vi.fn(async (..._args: Parameters<NonNullable<Parameters<typeof runTalk>[1]['confirm']>>) => {
      expect(driver.inputs()).toEqual([])
      driver.rows = [{ ...button, element_index: 19 }]
      return true
    })
    const run = await runTalk('Please click “play preview”', deps(driver, 'live', { confirm, confirmations: false }))
    expect(confirm).toHaveBeenCalledOnce()
    expect(confirm.mock.calls[0]).toEqual([expect.objectContaining({ verdict: 'confirm' }), 'Fixture app', box])
    expect(driver.calls.map(c => c.name)).toEqual(['list_windows', 'get_window_state', 'list_windows', 'get_window_state', 'list_windows', 'click'])
    expect(driver.inputs()).toEqual([{ name: 'click', args: {
      element_token: 's00000002:19', button: 'left', action: 'press', delivery_mode: 'background', post_action_wait: 'none', session: 'fixture-talk-named'
    } }])
    expect(run).toMatchObject({ ok: true, steps: [{ ran: true }] })
    expect(run.message).toMatch(/sent|requested/i)
  })

  it.each([
    ['different window', (d: Driver) => d.window.window_id++],
    ['different process', (d: Driver) => d.window.pid++],
    ['changed title', (d: Driver) => d.window.title = 'Other player'],
    ['window moved', (d: Driver) => d.window.bounds = { ...window.bounds, x: 101 }],
    ['button moved', (d: Driver) => d.rows = [{ ...button, frame: { ...box, x: 141 } }]],
    ['button was renamed', (d: Driver) => d.rows = [{ ...button, label: 'Replay', title: 'Replay' }]],
    ['new duplicate', (d: Driver) => d.rows.push({ ...button, element_index: 8 })],
    ['button became disabled', (d: Driver) => d.rows[0]!.enabled = false],
    ['target became obscured', (d: Driver) => d.window.is_on_screen = false],
  ])('refuses after confirmation if %s', async (_reason, mutation) => {
    const driver = new Driver()
    const confirm = vi.fn(async () => { mutation(driver); return true })
    expect((await runTalk(input, deps(driver, 'live', { confirm }))).ok).toBe(false)
    expect(confirm).toHaveBeenCalledOnce()
    expect(driver.inputs()).toEqual([])
  })

  it.each([
    ['unsafe name', 'click Delete', (d: Driver) => d.rows = [{ ...button, title: 'Delete', label: 'Delete' }]],
    ['partial label', 'click Play', (_d: Driver) => undefined],
    ['compound request', 'click Play preview then scroll', (_d: Driver) => undefined],
    ['question', 'click Play preview?', (_d: Driver) => undefined],
    ['duplicate title', input, (d: Driver) => d.rows.push({ ...button, element_index: 8, enabled: false })],
    ['not a button', input, (d: Driver) => d.rows[0]!.role = 'AXLink'],
    ['no press action', input, (d: Driver) => d.rows[0]!.actions = ['AXShowMenu']],
    ['known disabled', input, (d: Driver) => d.rows[0]!.enabled = false],
    ['enabled not proved', input, (d: Driver) => delete d.rows[0]!.enabled],
    ['no reliable frame', input, (d: Driver) => delete d.rows[0]!.frame],
    ['outside window', input, (d: Driver) => d.rows[0]!.frame = { ...box, x: 99 }],
    ['truncated', input, (d: Driver) => d.truncated = true],
    ['unknown front order', input, (d: Driver) => d.position = null],
    ['missing native title', input, (d: Driver) => d.missingTitle = true],
    ['dialog title', input, (d: Driver) => d.window = { ...d.window, title: 'Permanently remove this item?' }],
    ['misbound token', input, (d: Driver) => d.rows[0]!.element_token = 's00000100:7'],
  ])('fails closed with no confirmation or action for %s', async (_reason, text, mutation) => {
    const driver = new Driver()
    const confirm = vi.fn(async () => true)
    mutation(driver)
    expect((await runTalk(text, deps(driver, 'live', { confirm })))).toMatchObject({ route: 'instant', ok: false })
    expect(confirm).not.toHaveBeenCalled()
    expect(driver.inputs()).toEqual([])
  })

  it('will not match a partial app name or a whole-desktop target', async () => {
    const driver = new Driver()
    for (const app of ['Fixture', '', 'screen']) {
      expect((await runTalk(input, deps(driver, 'live', { app }))).ok).toBe(false)
    }
    expect(driver.calls.some(c => c.name === 'get_window_state' || c.name === 'get_desktop_state')).toBe(false)
  })

  it('does not post the verified token if this same app gains a newer top window during the post-approval AX read', async () => {
    const driver = new Driver()
    driver.promoteDuringSecondSnapshot = true
    const confirm = vi.fn(async () => true)
    const run = await runTalk(input, deps(driver, 'live', { confirm }))
    expect(confirm).toHaveBeenCalledOnce()
    expect(driver.snapshots).toBe(2)
    expect(driver.newTopVisible).toBe(true)
    expect(driver.inputs()).toEqual([])
    expect(run).toMatchObject({ ok: false, steps: [{ ran: false }], message: expect.stringContaining('changed') })
  })

  it('checks Stop after the final window revalidation and before dispatching any token', async () => {
    const driver = new Driver()
    let current = true
    driver.onWindowRead = count => { if (count === 3) current = false }
    const run = await runTalk(input, deps(driver, 'live', { confirm: async () => true, stillCurrent: () => current }))
    expect(driver.inputs()).toEqual([])
    expect(run).toMatchObject({ ok: false, message: 'Stopped.', steps: [{ ran: false }] })
  })

  it('cannot approve without confirmation or run after Stop; reports driver refusals without retry', async () => {
    const driver = new Driver()
    expect((await runTalk(input, deps(driver))).ok).toBe(false)
    expect((await runTalk(input, deps(driver, 'live', { confirm: async () => false }))).ok).toBe(false)
    let current = true
    expect((await runTalk(input, deps(driver, 'live', {
      confirm: async () => { current = false; return true }, stillCurrent: () => current
    }))).ok).toBe(false)
    expect(driver.inputs()).toEqual([])
    driver.refused = true
    expect((await runTalk(input, deps(driver, 'live', { confirm: async () => true }))).ok).toBe(false)
    expect(driver.inputs()).toHaveLength(1)
  })
})
