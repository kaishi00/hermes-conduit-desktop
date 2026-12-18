import { describe, expect, it, vi } from 'vitest'
import { exactGuideControl, GUIDANCE_TITLE, localGuidance } from '../src/main/localGuidance'

const screen = { x: -400, y: 90, width: 400, height: 700 }
const frame = { x: -200, y: 120, w: 140, h: 50 }
const button = { role: 'AXButton', label: 'Save to Files', frame }
const stack = { app_name: 'Preview', pid: 120, window_id: 7, z_index: 9, bounds: screen }
const overlay = { app_name: 'Conduit', pid: 555, window_id: 8, title: GUIDANCE_TITLE, z_index: 18, bounds: screen }
const result = (structuredContent: Record<string, unknown>) => ({ structuredContent, content: [] })
const reader = (windows: Record<string, unknown>[] = [stack], afterward = windows) => {
  const callTool = vi.fn()
    .mockResolvedValueOnce(result({ windows }))
    .mockResolvedValueOnce(result({ elements: [button], elements_complete: false }))
    .mockResolvedValueOnce(result({ windows: afterward }))
  return { callTool, run: localGuidance({ callTool }, 'Preview', 'save to files', 555) }
}

describe('local screen guidance', () => {
  it('locates exact controls in native screen coordinates across a negative display origin', () => {
    expect(exactGuideControl([button], ' SAVE   TO FILES ', screen)).toEqual({ x: -200, y: 120, width: 140, height: 50 })
    expect(exactGuideControl([button], 'Save', screen)).toBeNull()
    expect(exactGuideControl([button, { ...button, frame: undefined }], button.label, screen)).toBeNull()
    expect(exactGuideControl([{ ...button, frame: { ...frame, w: 800 } }], button.label, screen)).toBeNull()
    expect(exactGuideControl([{ ...button, role: 'AXTextField', value: 'Private' }], button.label, screen)).toBeNull()
  })

  it('ignores its own overlay and confirms the same foremost window after reading only AX', async () => {
    const windowOnly = reader([stack, overlay])
    await expect(windowOnly.run(() => true)).resolves.toMatchObject({ status: 'pointing' })
    expect(windowOnly.callTool.mock.calls).toEqual([
      ['list_windows', { on_screen_only: true }, 600],
      ['get_window_state', { pid: 120, window_id: 7, tree_format: 'elements', include_screenshot: false }, 650],
      ['list_windows', { on_screen_only: true }, 600],
    ])
  })

  it('does not read a background app, cancelled read, moved window, or unknowable stack', async () => {
    const other = { ...stack, pid: 1, app_name: 'Other', z_index: 52 }
    const cases = [reader([other, stack]), reader([{ ...stack, z_index: null }])]
    for (const one of cases) {
      await expect(one.run(() => true)).resolves.toEqual({ status: 'waiting', box: null })
      expect(one.callTool).toHaveBeenCalledTimes(1)
    }
    const cancelled = reader()
    await expect(cancelled.run(() => false)).resolves.toEqual({ status: 'waiting', box: null })
    const moved = reader([stack], [{ ...stack, bounds: { ...screen, x: -410 } }])
    await expect(moved.run(() => true)).resolves.toEqual({ status: 'waiting', box: null })
  })

  it('refuses to follow a same-app replacement window, even when it has the same button', async () => {
    const session = reader()
    await expect(session.run(() => true)).resolves.toMatchObject({ status: 'pointing' })
    session.callTool.mockResolvedValueOnce(result({ windows: [{ ...stack, window_id: 88 }] }))
    await expect(session.run(() => true)).resolves.toEqual({ status: 'lost', box: null })
    expect(session.callTool).toHaveBeenCalledTimes(4)
  })
})
