// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  capabilities: ['workspace-files'] as string[],
  texts: new Map<string, string>(),
  saves: [] as { path: string; content: string; expected_mtime?: number }[],
  saveCode: 0,
  hold: false,
  release: null as null | (() => void),
  asked: [] as string[],
  answer: true
}))

vi.mock('../src/renderer/src/gateway', () => ({
  gateway: {
    http: async (method: string, path: string, body?: unknown) => {
      const url = new URL(path, 'http://x')
      if (url.pathname === '/api/plugins/conduit_push/capabilities')
        return { version: '0.9.0', loaded_version: '0.9.0', restart_needed: false, capabilities: state.capabilities, managed_by: null, degraded: [] }
      if (url.pathname === '/api/plugins/conduit_push/workspace/list') return { entries: [{ name: 'notes.txt', path: '/r/notes.txt', mtime: 1 }] }
      if (url.pathname === '/api/fs/read-text') {
        const file = url.searchParams.get('path')!
        return { path: file, text: state.texts.get(file) ?? '' }
      }
      if (method === 'POST' && url.pathname === '/api/plugins/conduit_push/workspace/save') {
        if (state.saveCode) {
          const code = state.saveCode
          state.saveCode = 0
          throw Object.assign(new Error('This file changed on your Hermes host.'), { code })
        }
        const saved = body as { path: string; content: string; expected_mtime?: number }
        state.saves.push(saved)
        if (state.hold) await new Promise<void>(resolve => (state.release = resolve))
        return { entry: { mtime: 2 } }
      }
      return {}
    }
  },
  GatewayError: class extends Error {}
}))

vi.mock('../src/renderer/src/state/dialogs', () => {
  const ask = async (message: string) => {
    state.asked.push(message)
    return state.answer
  }
  return { ask, usePageDialogs: () => ({ ask }) }
})

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

beforeEach(() => {
  state.capabilities = ['workspace-files']
  state.texts = new Map([['/r/notes.txt', 'first line']])
  state.saves = []
  state.saveCode = 0
  state.hold = false
  state.release = null
  state.asked = []
  state.answer = true
  document.body.innerHTML = ''
  localStorage.clear()
  ;(window as unknown as { conduit: unknown }).conduit = new Proxy(
    { platform: 'linux' } as Record<string, unknown>,
    { get: (target, key: string) => (key in target ? target[key] : () => () => {}) }
  )
})

const settle = () =>
  act(async () => {
    for (let i = 0; i < 6; i++) await new Promise(resolve => setTimeout(resolve, 0))
  })

const mount = async (file: { path: string; profile?: string }) => {
  const path = '../src/renderer/src/components/FileViewer.tsx'
  const { FileViewer } = (await import(/* @vite-ignore */ path)) as { FileViewer: unknown }
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const closed = vi.fn()
  const draw = (profile?: string) =>
    act(() =>
      root.render(
        createElement(FileViewer as never, {
          file: { path: file.path, profile, saving: false, onDownload: () => {} },
          name: file.path.split('/').pop()!,
          onClose: closed
        } as never)
      )
    )
  draw(file.profile)
  await settle()
  const button = (text: string) => [...document.body.querySelectorAll('button')].find(b => b.textContent === text) as HTMLButtonElement | undefined
  return { host, root, button, closed, draw: async (profile?: string) => { draw(profile); await settle() } }
}

describe('a staged table opens from its bytes', () => {
  it('keeps record identity when sorting and filtering a nullable decimal column', async () => {
    const path = '../src/renderer/src/components/FileViewer.tsx'
    const { FileViewer } = (await import(/* @vite-ignore */ path)) as { FileViewer: unknown }
    const root = createRoot(document.createElement('div'))
    const text = ['Name,Value', 'blank,', 'keep A,-2', 'keep B,-10', 'keep C,0.2', 'keep D,0.11',
      ...Array.from({ length: 21 }, (_, i) => 'other,' + (i + 1))].join('\n')
    const staged = { name: 'amounts.csv', mime: 'text/csv', base64: btoa(text) }
    act(() => root.render(createElement(FileViewer as never, { file: { staged }, name: staged.name, onClose: vi.fn() } as never)))
    const numbers = () => [...document.querySelectorAll('tbody th')].map(cell => Number(cell.textContent))
    const click = (name: string) => act(() => [...document.querySelectorAll('button')].find(b => b.textContent === name)!.click())
    const sort = () => act(() => document.querySelectorAll<HTMLButtonElement>('thead button')[1].click())
    try {
      sort()
      expect(numbers().slice(0, 4)).toEqual([4, 3, 6, 5])
      click('Forward')
      expect(numbers()).toEqual([2])
      const input = document.querySelector<HTMLInputElement>('input[type=search]')!
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'keep')
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
      expect(numbers()).toEqual([4, 3, 6, 5])
      click('Source')
      expect(document.querySelector('pre')?.textContent).toBe(text)
      click('Table')
      expect(numbers()).toEqual([4, 3, 6, 5])
      sort()
      expect(numbers()).toEqual([5, 6, 3, 4])
      sort()
      expect(numbers()).toEqual([3, 4, 5, 6])
      expect(state.saves).toHaveLength(0)
    } finally {
      act(() => root.unmount())
    }
  })

  it('pages, filters and shows the original source without sending or saving it', async () => {
    const path = '../src/renderer/src/components/FileViewer.tsx'
    const { FileViewer } = (await import(/* @vite-ignore */ path)) as { FileViewer: unknown }
    const root = createRoot(document.createElement('div'))
    const text = 'ID,Name\r\n' + Array.from({ length: 26 }, (_, i) => i + ',"Bay, ' + i + '"').join('\r\n')
    const show = (base64: string) => {
      const staged = { name: 'bays.CSV', mime: 'text/csv', base64 }
      act(() => root.render(createElement(FileViewer as never, { file: { staged }, name: staged.name, onClose: vi.fn() } as never)))
    }
    show(btoa(text))
    const numbers = () => [...document.querySelectorAll('tbody th')].map(cell => cell.textContent)
    const click = (name: string) => act(() => [...document.querySelectorAll('button')].find(b => b.textContent === name)!.click())
    expect(numbers()).toHaveLength(25)
    click('Forward')
    expect(numbers()).toEqual(['27'])
    const input = document.querySelector<HTMLInputElement>('input[type=search]')!
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'BAY, 14')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(numbers()).toEqual(['16'])
    click('Source')
    expect(document.querySelector('pre')?.textContent).toBe(text)
    click('Table')
    expect(numbers()).toEqual(['16'])
    show(btoa('one,two,three\nx,y,3\nx,y,2'))
    act(() => document.querySelectorAll<HTMLButtonElement>('thead button')[2].click())
    expect(numbers()).toEqual(['3', '2'])
    show(btoa('one,two\n3,4\n5,6'))
    expect(numbers()).toEqual(['2', '3'])
    expect(document.querySelector('th[aria-sort]')).toBeNull()
    show(btoa('one,two\n3,4'))
    expect(numbers()).toEqual(['2'])
    act(() => document.querySelector<HTMLInputElement>('input[type=checkbox]')!.click())
    expect(numbers()).toEqual(['1', '2'])
    show('/w==')
    expect(document.querySelector('table')).toBeNull()
    expect(document.body.textContent).toContain("This file isn't text")
    expect(state.saves).toHaveLength(0)
    act(() => root.unmount())
  })
})

describe('a text file the card opens, edited in the viewer (issue 1627)', () => {
  it('offers Edit beside Download, and saves the words through the plugin with the version it listed', async () => {
    const { button } = await mount({ path: '/r/notes.txt' })
    expect(document.body.textContent).toContain('first line')
    expect(button('Download')).toBeTruthy()
    const edit = button('Edit')
    expect(edit).toBeTruthy()

    act(() => edit!.click())
    await settle()
    const editor = document.body.querySelector('.ws-editor') as HTMLTextAreaElement
    expect(editor.value).toBe('first line')
    expect(button('Save')).toBeTruthy()
    expect(button('Cancel')).toBeTruthy()

    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
      setter.call(editor, 'first line, corrected')
      editor.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await settle()
    act(() => button('Save')!.click())
    await settle()

    expect(state.saves).toHaveLength(1)
    expect(state.saves[0]).toEqual({ root: '/r', path: '/r/notes.txt', content: 'first line, corrected', expected_mtime: 1 })
    expect(document.body.querySelector('.ws-editor')).toBeNull()
    expect(document.body.textContent).toContain('first line, corrected')
  })

  it('indents two spaces on a bare Tab and leaves Shift+Tab to the window, as the Markdown editor does (desktop#2098)', async () => {
    const { button } = await mount({ path: '/r/notes.txt' })
    act(() => button('Edit')!.click())
    await settle()
    const editor = document.body.querySelector('.ws-editor') as HTMLTextAreaElement
    editor.setSelectionRange(0, 0)
    let tabCanceled = false
    act(() => {
      tabCanceled = !editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
    })
    await settle()
    expect(tabCanceled).toBe(true)
    expect((document.body.querySelector('.ws-editor') as HTMLTextAreaElement).value).toBe('  first line')

    const shifted = document.body.querySelector('.ws-editor') as HTMLTextAreaElement
    let shiftCanceled = true
    act(() => {
      shiftCanceled = !shifted.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }))
    })
    await settle()
    expect(shiftCanceled).toBe(false)
    expect((document.body.querySelector('.ws-editor') as HTMLTextAreaElement).value).toBe('  first line')
  })

  it('asks before replacing a file that changed on the host meanwhile, then saves over it', async () => {
    const { button } = await mount({ path: '/r/notes.txt' })
    state.saveCode = 409
    act(() => button('Edit')!.click())
    await settle()
    act(() => button('Save')!.click())
    await settle()
    expect(state.asked[0]).toContain('This file changed on your Hermes host.')
    expect(state.asked[0]).toContain('Replace it with your changes?')
    expect(state.saves).toHaveLength(1)
    expect(state.saves[0].expected_mtime).toBeUndefined()
  })

  it('keeps the words typed while the save was running, as the Folder keeps them', async () => {
    state.hold = true
    const { button } = await mount({ path: '/r/notes.txt' })
    act(() => button('Edit')!.click())
    await settle()
    const type = (text: string) => {
      const editor = document.body.querySelector('.ws-editor') as HTMLTextAreaElement
      act(() => {
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
        setter.call(editor, text)
        editor.dispatchEvent(new Event('input', { bubbles: true }))
      })
    }
    act(() => button('Save')!.click())
    await settle()
    type('first line, corrected while saving')
    await settle()
    act(() => state.release!())
    await settle()

    expect(state.saves.map(save => save.content)).toEqual(['first line'])
    const editor = document.body.querySelector('.ws-editor') as HTMLTextAreaElement | null
    expect(editor).not.toBeNull()
    expect(editor!.value).toBe('first line, corrected while saving')
  })

  it('asks before Done while a save is still running, since the words typed after it began are not in it', async () => {
    state.hold = true
    const { button, closed } = await mount({ path: '/r/notes.txt' })
    act(() => button('Edit')!.click())
    await settle()
    act(() => button('Save')!.click())
    await settle()
    const editor = document.body.querySelector('.ws-editor') as HTMLTextAreaElement
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
      setter.call(editor, 'typed after the save began')
      editor.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await settle()
    state.answer = false
    act(() => button('Done')!.click())
    await settle()
    expect(state.asked).toEqual(['Discard unsaved changes?'])
    expect(closed).not.toHaveBeenCalled()
    act(() => state.release!())
    await settle()
  })

  it('asks before Done throws away the words typed here, and keeps the viewer open when told no', async () => {
    const { button, closed } = await mount({ path: '/r/notes.txt' })
    act(() => button('Edit')!.click())
    await settle()
    const editor = document.body.querySelector('.ws-editor') as HTMLTextAreaElement
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
      setter.call(editor, 'half a thought')
      editor.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await settle()
    state.answer = false
    act(() => button('Done')!.click())
    await settle()
    expect(state.asked).toEqual(['Discard unsaved changes?'])
    expect(closed).not.toHaveBeenCalled()
    expect(document.body.querySelector('.ws-editor')).not.toBeNull()

    state.answer = true
    act(() => button('Done')!.click())
    await settle()
    expect(closed).toHaveBeenCalledTimes(1)
  })

  it('leaves the editor for a profile change, as the text is read again for that profile', async () => {
    const { button, draw } = await mount({ path: '/r/notes.txt', profile: 'one' })
    act(() => button('Edit')!.click())
    await settle()
    expect(document.body.querySelector('.ws-editor')).not.toBeNull()
    await draw('two')
    expect(document.body.querySelector('.ws-editor')).toBeNull()
    expect(button('Edit')).toBeTruthy()
  })

  it('offers no Edit when the plugin does not save files, and none for a configuration file', async () => {
    state.capabilities = []
    const bare = await mount({ path: '/r/notes.txt' })
    expect(bare.button('Download')).toBeTruthy()
    expect(bare.button('Edit')).toBeUndefined()

    state.capabilities = ['workspace-files']
    const config = await mount({ path: '/r/notes.json' })
    expect(config.button('Edit')).toBeUndefined()
  })
})
