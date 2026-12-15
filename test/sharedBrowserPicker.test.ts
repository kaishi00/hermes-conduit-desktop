import { describe, expect, it } from 'vitest'
import type { WebContents } from 'electron'
import { pageFiles } from '../src/main/sharedBrowserFiles'
import type { HandsResult } from '../src/main/sharedBrowserHands'

// The picker the bot's click opens, through a fake DevTools protocol (desktop#1851 review leftovers).

function fakeTab(answer: (method: string, params?: Record<string, unknown>) => Promise<unknown>) {
  const sent: Array<{ method: string; params?: Record<string, unknown> }> = []
  let relay: ((event: unknown, method: string, params: Record<string, unknown>) => void) | null = null
  let attached = false
  const contents = {
    isDestroyed: () => false,
    debugger: {
      isAttached: () => attached,
      attach: () => (attached = true),
      detach: () => (attached = false),
      on: (_name: string, listener: typeof relay) => (relay = listener),
      removeListener: () => (relay = null),
      sendCommand: (method: string, params?: Record<string, unknown>) => {
        sent.push({ method, params })
        return answer(method, params)
      }
    }
  } as unknown as WebContents
  const open = (backendNodeId: number) => relay?.(null, 'Page.fileChooserOpened', { backendNodeId, mode: 'selectSingle' })
  return { contents, sent, open }
}

const clicked: HandsResult = { success: true, acted: 'clicked Upload' }

describe('the bot’s picker', () => {
  it('shows pickers again after an ask to hold them back that failed, as it may still land', async () => {
    const tab = fakeTab(async (method, params) => {
      if (method === 'Page.setInterceptFileChooserDialog' && params?.enabled) throw new Error('The page didn’t answer.')
      return {}
    })
    const files = pageFiles(() => tab.contents)
    await expect(files.byPicker(async arm => (await arm(), clicked), 10, ['/tmp/a.txt'])).rejects.toThrow()
    expect(tab.sent).toContainEqual({ method: 'Page.setInterceptFileChooserDialog', params: { enabled: false } })
  })

  it('puts nothing in a picker opened after the user stopped the bot by acting', async () => {
    const tab = fakeTab(async () => ({}))
    const stop = new AbortController()
    const files = pageFiles(() => tab.contents)
    const done = await files.byPicker(
      async arm => {
        await arm()
        stop.abort('user')
        tab.open(42)
        return clicked
      },
      10,
      ['/tmp/a.txt'],
      stop.signal
    )
    expect(done.picker).toBe('none')
    expect(tab.sent.some(step => step.method === 'DOM.setFileInputFiles')).toBe(false)
  })

  it('puts the files in the picker the bot’s click opened', async () => {
    const tab = fakeTab(async () => ({}))
    const files = pageFiles(() => tab.contents)
    const done = await files.byPicker(async arm => (await arm(), tab.open(7), clicked), 10, ['/tmp/a.txt'], new AbortController().signal)
    expect(done.picker).toBe('set')
    expect(tab.sent).toContainEqual({ method: 'DOM.setFileInputFiles', params: { files: ['/tmp/a.txt'], backendNodeId: 7 } })
  })
})
