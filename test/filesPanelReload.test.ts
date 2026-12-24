// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// The host's file: its text and date move on as a scheduled job rewrites it.
const sheet = '\uFEFFid,description\r\n9,"keep B"\r\n1,"keep A"\n3,skip\r'
let showSheet = false
let version = 1
let dateless = false
let saveCode = 0
const saves: unknown[] = []
const reads: string[] = []
// While set, a text read waits until `release` is called.
let held: (() => void) | null = null
let holdReads = false
// While set, a save answer waits until its release is called.
let heldSave: (() => void) | null = null
let holdSaves = false
// Dialogs: answer at once, or wait for the test to answer.
const asked: string[] = []
let askAnswer = true
let heldAsk: ((ok: boolean) => void) | null = null
let holdAsk = false
vi.mock('../src/renderer/src/gateway', () => ({
  gateway: {
    http: async (_method: string, path: string, body?: unknown) => {
      const url = new URL(path, 'http://x')
      if (url.pathname.endsWith('/list'))
        return {
          entries: [
            ...(showSheet ? [{ name: 'sheet.csv', path: '/r/sheet.csv', mtime: version }] : []),
            { name: 'notes.md', path: '/r/notes.md', mtime: version },
            { name: 'notes.txt', path: '/r/notes.txt', mtime: 1 }
          ]
        }
      if (url.pathname.endsWith('/read-text')) {
        const file = url.searchParams.get('path')!
        reads.push(file)
        const text = `version ${version}`
        if (holdReads) await new Promise<void>(resolve => (held = resolve))
        return file === '/r/sheet.csv'
          ? { text: sheet, path: file, byteSize: new TextEncoder().encode(sheet).length }
          : { path: file, text }
      }
      if (url.pathname.endsWith('/save')) {
        saves.push(body)
        if (showSheet && (body as { expected_mtime?: number }).expected_mtime !== version) saveCode = 409
        if (holdSaves) await new Promise<void>(resolve => (heldSave = resolve))
        if (saveCode) {
          const code = saveCode
          saveCode = 0
          throw Object.assign(new Error('This file changed on your Hermes host.'), { code })
        }
        return dateless ? {} : { entry: { mtime: 100 } }
      }
      return {}
    }
  },
  GatewayError: class extends Error {}
}))
vi.mock('../src/renderer/src/state/dialogs', () => {
  const ask = async (message: string) => {
    asked.push(message)
    if (holdAsk) return new Promise<boolean>(resolve => (heldAsk = resolve))
    return askAnswer
  }
  return { usePageDialogs: () => ({ ask, askText: async () => null }) }
})

beforeEach(() => {
  holdReads = false
  held = null
  holdSaves = false
  heldSave = null
  saveCode = 0
  showSheet = false
  version = 1
  dateless = false
  saves.length = 0
  reads.length = 0
  asked.length = 0
  askAnswer = true
  holdAsk = false
  heldAsk = null
  localStorage.clear()
  ;(window as unknown as { conduit: unknown }).conduit = new Proxy(
    { platform: 'linux' } as Record<string, unknown>,
    { get: (target, key: string) => (key in target ? target[key] : () => () => {}) }
  )
})

const settle = () => act(async () => {
  for (let i = 0; i < 8; i++) await new Promise(resolve => setTimeout(resolve, 0))
})

// PocketManey, Reddit 2026-11-30: a file open in the Folder kept its old text
// after a scheduled job rewrote it, and Refresh didn't read it again.
describe('a file open in the Folder shows what the host has now', () => {
  it('keeps CSV edits bound to record numbers, preserves a conflicted draft and cancels without a write', async () => {
    showSheet = true
    const path = '../src/renderer/src/components/FilesPanel.tsx'
    const { FilesPanel } = (await import(/* @vite-ignore */ path)) as { FilesPanel: unknown }
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    const click = async (label: string) => {
      const control = [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === label)!
      act(() => control.click())
      await settle()
    }
    const type = (selector: string, value: string) => {
      const el = host.querySelector(selector)!
      act(() => {
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!.call(el, value)
        el.dispatchEvent(new Event('input', { bubbles: true }))
      })
    }
    try {
      act(() => root.render(createElement(FilesPanel as never, { root: '/r', refreshKey: 0, onInsertPath: () => {}, onClose: () => {} } as never)))
      await settle()
      act(() => host.querySelector<HTMLButtonElement>('.ws-tree [title*="sheet.csv"]')!.click())
      await settle()
      await click('Edit')
      await click('Table')
      await click('id ↕')
      expect(host.querySelector('.cell-grid [aria-sort="ascending"]')?.textContent).toContain('Text ↑')
      type('.cell-tools input[type=search]', 'keep')
      expect(host.querySelector('.cell-grid tbody th')!.textContent).toBe('3')
      await click('keep A')
      type('.cell-field textarea', 'more')
      type('.cell-field textarea', 'more,"text"')
      expect(host.querySelector('.cell-field span')!.textContent).toContain('#3')
      await click('Source')
      expect(host.querySelector<HTMLTextAreaElement>('.ws-editor')!.value).toContain('1,"more,""text"""')
      await click('Table')
      await click('Undo')
      expect(host.querySelector<HTMLTextAreaElement>('.cell-field textarea')!.value).toBe('keep A')
      type('.cell-field textarea', 'final,\nvalue')
      expect(saves).toEqual([])
      expect(reads).toEqual(['/r/sheet.csv'])
      saveCode = 409
      await click('Save')
      expect(saves).toEqual([{ root: '/r', path: '/r/sheet.csv', expected_mtime: 1, content: sheet.replace('keep A', 'final,\r\nvalue') }])
      expect(asked).toEqual([])
      expect(host.textContent).toContain('Copy your edits before reopening')
      expect(host.querySelector<HTMLTextAreaElement>('.cell-field textarea')!.value).toBe('final,\nvalue')
      await click('Cancel')
      await click('Edit')
      await click('Table')
      expect(host.querySelector('[title="keep A"]')).not.toBeNull()
      expect(saves).toHaveLength(1)
    } finally { act(() => root.unmount()); host.remove() }
  })


  it('Refresh and the window coming back read the file on screen again, and a draft with changes is kept and told', async () => {
    const path = '../src/renderer/src/components/FilesPanel.tsx'
    const { FilesPanel } = (await import(/* @vite-ignore */ path)) as { FilesPanel: unknown }
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    act(() => root.render(createElement(FilesPanel as never, { root: '/r', refreshKey: 0, onInsertPath: () => {}, onClose: () => {} } as never)))
    await settle()
    const row = [...host.querySelectorAll('.ws-tree .ws-row')].find(b => b.textContent?.includes('notes.md')) as HTMLButtonElement
    act(() => row.click())
    await settle()
    const shown = () => host.querySelector('.ws-code, .ws-markdown')?.textContent ?? ''
    expect(shown()).toContain('version 1')

    // Refresh reads it again in place.
    version = 2
    act(() => (host.querySelector('.ws-head [aria-label="Refresh"]') as HTMLButtonElement).click())
    await settle()
    expect(shown()).toContain('version 2')

    // Back to the window: read again, once for focus that comes and goes at once.
    version = 3
    act(() => {
      window.dispatchEvent(new Event('focus'))
    })
    await settle()
    expect(shown()).toContain('version 3')
    const readsAfterFocus = reads.length
    act(() => {
      window.dispatchEvent(new Event('focus'))
    })
    await settle()
    expect(reads.length).toBe(readsAfterFocus)

    // Being edited with no changes yet: the editor takes the new text.
    const edit = [...host.querySelectorAll('.ws-viewer-head button')].find(b => b.textContent === 'Edit') as HTMLButtonElement
    act(() => edit.click())
    await settle()
    const editor = host.querySelector('.ws-editor') as HTMLTextAreaElement
    version = 4
    act(() => (host.querySelector('.ws-head [aria-label="Refresh"]') as HTMLButtonElement).click())
    await settle()
    expect((host.querySelector('.ws-editor') as HTMLTextAreaElement).value).toBe('version 4')
    expect(host.querySelector('.ws-viewer [role="status"]')).toBeNull()

    // Being edited with changes: the draft stays, the editor says the file moved on.
    const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
    act(() => {
      setValue.call(editor, 'my words')
      editor.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await settle()
    version = 5
    const readsBeforeEdit = reads.length
    act(() => (host.querySelector('.ws-head [aria-label="Refresh"]') as HTMLButtonElement).click())
    await settle()
    expect((host.querySelector('.ws-editor') as HTMLTextAreaElement).value).toBe('my words')
    expect(host.querySelector('.ws-viewer [role="status"]')?.textContent).toContain('changed on your Hermes host')
    expect(reads.length).toBe(readsBeforeEdit)

    // The changes undone: the next refresh takes the file's text and date, and the notice goes.
    act(() => {
      setValue.call(host.querySelector('.ws-editor'), 'version 4')
      host.querySelector('.ws-editor')!.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await settle()
    version = 6
    act(() => (host.querySelector('.ws-head [aria-label="Refresh"]') as HTMLButtonElement).click())
    await settle()
    expect((host.querySelector('.ws-editor') as HTMLTextAreaElement).value).toBe('version 6')
    expect(host.querySelector('.ws-viewer [role="status"]')).toBeNull()
    act(() => root.unmount())
  })

  it.each([false, true])('an outstanding read cannot replace saved text or lose its guard (dateless: %s)', async missing => {
    dateless = missing
    const path = '../src/renderer/src/components/FilesPanel.tsx'
    const { FilesPanel } = (await import(/* @vite-ignore */ path)) as { FilesPanel: unknown }
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    act(() => root.render(createElement(FilesPanel as never, { root: '/r', refreshKey: 0, onInsertPath: () => {}, onClose: () => {} } as never)))
    await settle()
    const row = [...host.querySelectorAll('.ws-tree .ws-row')].find(b => b.textContent?.includes('notes.md')) as HTMLButtonElement
    act(() => row.click())
    await settle()
    const edit = [...host.querySelectorAll('.ws-viewer-head button')].find(b => b.textContent === 'Edit') as HTMLButtonElement
    act(() => edit.click())
    await settle()

    // A refresh's read goes out with the draft still unchanged, and waits.
    version = 2
    holdReads = true
    act(() => (host.querySelector('.ws-head [aria-label="Refresh"]') as HTMLButtonElement).click())
    await settle()
    expect(held).not.toBeNull()

    // Typed and saved meanwhile.
    const editor = host.querySelector('.ws-editor') as HTMLTextAreaElement
    const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
    act(() => {
      setValue.call(editor, 'mine')
      editor.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await settle()
    act(() => ([...host.querySelectorAll('.ws-viewer-head button')].find(b => b.textContent === 'Save') as HTMLButtonElement).click())
    await settle()
    expect(host.querySelector('.ws-code, .ws-markdown')?.textContent).toContain('mine')

    // The old read lands: the saved text stays.
    holdReads = false
    act(() => held!())
    await settle()
    expect(host.querySelector('.ws-code, .ws-markdown')?.textContent).toContain('mine')
    expect(host.querySelector('.ws-viewer [role="status"]')).toBeNull()
    const click = (label: string) => act(() => ([...host.querySelectorAll('.ws-viewer-head button')].find(b => b.textContent === label) as HTMLButtonElement).click())
    click('Edit')
    act(() => {
      const field = host.querySelector('.ws-editor')!
      setValue.call(field, 'second edit')
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
    click('Save')
    await settle()
    expect(saves[1]).toMatchObject({ content: 'second edit', expected_mtime: missing ? 1 : 100 })
    act(() => root.unmount())
  })

  it('a panel the workbench keeps hidden doesn’t refresh as the window comes back, and catches up when shown', async () => {
    const path = '../src/renderer/src/components/FilesPanel.tsx'
    const { FilesPanel } = (await import(/* @vite-ignore */ path)) as { FilesPanel: unknown }
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    const props = { root: '/r', refreshKey: 0, onInsertPath: () => {}, onClose: () => {}, embedded: true }
    act(() => root.render(createElement(FilesPanel as never, { ...props, shown: false } as never)))
    await settle()
    const row = [...host.querySelectorAll('.ws-tree .ws-row')].find(b => b.textContent?.includes('notes.md')) as HTMLButtonElement
    act(() => row.click())
    await settle()
    expect(reads.length).toBe(1)
    act(() => {
      window.dispatchEvent(new Event('focus'))
    })
    await settle()
    expect(reads.length).toBe(1)

    // Shown again: the file is read again, with what changed while hidden.
    version = 2
    act(() => root.render(createElement(FilesPanel as never, { ...props, shown: true } as never)))
    await settle()
    expect(reads.length).toBe(2)
    expect(host.querySelector('.ws-code, .ws-markdown')?.textContent).toContain('version 2')
    act(() => root.unmount())
  })

  it('a Markdown file edits with the formatting bar and a live preview, as an artifact does (desktop#2066)', async () => {
    const path = '../src/renderer/src/components/FilesPanel.tsx'
    const { FilesPanel } = (await import(/* @vite-ignore */ path)) as { FilesPanel: unknown }
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    act(() => root.render(createElement(FilesPanel as never, { root: '/r', refreshKey: 0, onInsertPath: () => {}, onClose: () => {} } as never)))
    await settle()
    const row = [...host.querySelectorAll('.ws-tree .ws-row')].find(b => b.textContent?.includes('notes.md')) as HTMLButtonElement
    act(() => row.click())
    await settle()
    act(() => ([...host.querySelectorAll('.ws-viewer-head button')].find(b => b.textContent === 'Edit') as HTMLButtonElement).click())
    await settle()
    const editor = host.querySelector<HTMLTextAreaElement>('.document-editor textarea')!
    expect(editor.value).toBe('version 1')
    editor.setSelectionRange(0, 7)
    const bold = [...host.querySelectorAll<HTMLButtonElement>('.document-editor-format button')].find(b => b.textContent === 'Bold')!
    act(() => bold.click())
    await settle()
    expect(host.querySelector<HTMLTextAreaElement>('.document-editor textarea')!.value).toBe('**version** 1')
    expect(host.querySelector('.document-editor-preview strong')?.textContent).toBe('version')

    // A line already in a list stays as it is, and so does the selection.
    const field = host.querySelector<HTMLTextAreaElement>('.document-editor textarea')!
    const list = [...host.querySelectorAll<HTMLButtonElement>('.document-editor-format button')].find(b => b.textContent === 'Bulleted list')!
    act(() => list.click())
    await settle()
    field.setSelectionRange(field.value.length, field.value.length)
    act(() => list.click())
    expect(field.value).toBe('- **version** 1')
    expect([field.selectionStart, field.selectionEnd]).toEqual([field.value.length, field.value.length])

    // Tab indents by two spaces rather than leaving the editor.
    field.setSelectionRange(0, 0)
    act(() => {
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))
    })
    await settle()
    expect(host.querySelector<HTMLTextAreaElement>('.document-editor textarea')!.value).toBe('  - **version** 1')
    expect(host.querySelector('.document-editor textarea')!.getAttribute('spellcheck')).toBe('false')
    act(() => root.unmount())
  })

  it('a Markdown file shows formatted, with Show Source beside Download (issue 1043)', async () => {
    const path = '../src/renderer/src/components/FilesPanel.tsx'
    const { FilesPanel } = (await import(/* @vite-ignore */ path)) as { FilesPanel: unknown }
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    act(() => root.render(createElement(FilesPanel as never, { root: '/r', refreshKey: 0, onInsertPath: () => {}, onClose: () => {} } as never)))
    await settle()
    const row = [...host.querySelectorAll('.ws-tree .ws-row')].find(b => b.textContent?.includes('notes.md')) as HTMLButtonElement
    act(() => row.click())
    await settle()
    expect(host.querySelector('.ws-markdown')?.textContent).toContain('version 1')
    expect(host.querySelector('.ws-code')).toBeNull()
    const toggle = () => [...host.querySelectorAll('.ws-viewer-head button')].find(b => /Show (Source|Formatted)/.test(b.textContent ?? '')) as HTMLButtonElement
    expect(toggle().textContent).toBe('Show Source')
    act(() => toggle().click())
    await settle()
    expect(host.querySelector('.ws-code')?.textContent).toContain('version 1')
    expect(toggle().textContent).toBe('Show Formatted')
    act(() => root.unmount())
  })

  it('the Folder plain-text editor indents two spaces on a bare Tab and leaves Shift+Tab to the window (desktop#2098)', async () => {
    const path = '../src/renderer/src/components/FilesPanel.tsx'
    const { FilesPanel } = (await import(/* @vite-ignore */ path)) as { FilesPanel: unknown }
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    act(() => root.render(createElement(FilesPanel as never, { root: '/r', refreshKey: 0, onInsertPath: () => {}, onClose: () => {} } as never)))
    await settle()
    const row = [...host.querySelectorAll('.ws-tree .ws-row')].find(b => b.textContent?.includes('notes.txt')) as HTMLButtonElement
    act(() => row.click())
    await settle()
    act(() => ([...host.querySelectorAll('.ws-viewer-head button')].find(b => b.textContent === 'Edit') as HTMLButtonElement).click())
    await settle()
    const editor = host.querySelector<HTMLTextAreaElement>('.ws-editor')!
    expect(editor.value).toBe('version 1')
    editor.setSelectionRange(0, 0)
    let tabCanceled = false
    act(() => {
      tabCanceled = !editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
    })
    await settle()
    expect(tabCanceled).toBe(true)
    const indented = host.querySelector<HTMLTextAreaElement>('.ws-editor')!
    expect(indented.value).toBe('  version 1')
    expect([indented.selectionStart, indented.selectionEnd]).toEqual([2, 2])
    let shiftCanceled = true
    act(() => {
      shiftCanceled = !indented.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }))
    })
    await settle()
    expect(shiftCanceled).toBe(false)
    expect(host.querySelector<HTMLTextAreaElement>('.ws-editor')!.value).toBe('  version 1')
    act(() => root.unmount())
  })
})

// desktop#2246: a save's answer or 409 confirmation can arrive after its tab,
// draft or words changed.
describe('a Folder save that lands after its tab or draft changed', () => {
  const mountFolder = async (initial?: { path: string; id: number }) => {
    const path = '../src/renderer/src/components/FilesPanel.tsx'
    const { FilesPanel } = (await import(/* @vite-ignore */ path)) as { FilesPanel: unknown }
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    const render = (reveal?: { path: string; id: number }) =>
      act(() => root.render(createElement(FilesPanel as never, { root: '/r', refreshKey: 0, reveal, onInsertPath: () => {}, onClose: () => {} } as never)))
    render(initial)
    await settle()
    const row = (name: string) =>
      [...host.querySelectorAll('.ws-tree .ws-row')].find(b => b.textContent?.includes(name)) as HTMLButtonElement
    const button = (label: string) =>
      [...host.querySelectorAll('.ws-viewer-head button')].find(b => b.textContent === label) as HTMLButtonElement
    const tabs = () => [...host.querySelectorAll<HTMLButtonElement>('.ws-tab [role="tab"]')]
    const click = async (control: Element | null | undefined) => {
      if (!control) throw new Error('control missing')
      act(() => (control as HTMLElement).click())
      await settle()
    }
    const type = async (text: string) => {
      const editor = host.querySelector<HTMLTextAreaElement>('.ws-editor')!
      const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
      act(() => {
        setValue.call(editor, text)
        editor.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await settle()
    }
    return { host, root, row, button, tabs, click, type, render }
  }
  const shown = (host: HTMLElement) => host.querySelector('.ws-code, .ws-markdown')?.textContent ?? ''
  const asksReplace = () => asked.some(message => message.includes('Replace it with your changes?'))

  it.each(['opening', 'open'])('keeps the CSV version on Save and retry when a reply targets an %s Folder', async state => {
    showSheet = true
    holdReads = true
    const reveal = { path: '/r/sheet.csv', id: 1 }
    const { host, root, render, button, click } = await mountFolder(state === 'opening' ? reveal : undefined)
    try {
      if (state === 'open') render(reveal)
      await settle()
      expect(reads).toEqual(['/r/sheet.csv'])
      // Another writer replaced the file after the host took the text snapshot.
      version = 2
      held!()
      await settle()
      await click(button('Edit'))
      await click([...host.querySelectorAll('.cell-tools button')].find(b => b.textContent === 'Table'))
      await click(host.querySelector('[title="keep A"]'))
      const editor = host.querySelector<HTMLTextAreaElement>('.cell-field textarea')!
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(editor, 'edited')
        editor.dispatchEvent(new Event('input', { bubbles: true }))
      })
      for (const attempt of [1, 2]) {
        await click(button('Save'))
        expect(saves).toHaveLength(attempt)
        expect(saves.at(-1)).toMatchObject({ expected_mtime: 1, content: sheet.replace('keep A', 'edited') })
        expect(host.textContent).toContain('Copy your edits before reopening')
        expect(host.querySelector<HTMLTextAreaElement>('.cell-field textarea')?.value).toBe('edited')
      }
      expect(asked).toEqual([])
      expect(reads).toEqual(['/r/sheet.csv'])
    } finally { act(() => root.unmount()); host.remove() }
  })

  it('a fresh read after a dateless save pairs the new date with the text, and the next save sends that date', async () => {
    dateless = true
    const { host, root, row, button, click, type } = await mountFolder()
    await click(row('notes.md'))
    await click(button('Edit'))
    await type('saved text')
    await click(button('Save'))
    expect(saves).toHaveLength(1)

    version = 5
    await click(host.querySelector('.ws-head [aria-label="Refresh"]') as HTMLButtonElement)
    expect(shown(host)).toContain('version 5')

    await click(button('Edit'))
    await type('after repair')
    await click(button('Save'))
    expect(saves[1]).toMatchObject({ content: 'after repair', expected_mtime: 5 })
    act(() => root.unmount())
  })

  it('a save held while its tab is closed and reopened leaves the replacement tab’s text and date alone', async () => {
    const { host, root, row, button, tabs, click, type } = await mountFolder()
    await click(row('notes.md'))
    await click(host.querySelector('[data-back]'))
    await click(row('notes.txt'))
    await click(tabs().find(tab => tab.textContent?.includes('notes.md')))
    await click(button('Edit'))
    await type('old tab text')

    holdSaves = true
    await click(button('Save'))
    expect(heldSave).not.toBeNull()
    expect(saves).toHaveLength(1)

    // Close the tab that is saving (the discard is confirmed), then reopen it
    // on a fresh read and edit it.
    await click(host.querySelector('.ws-tab.on .ws-tab-close'))
    await click(host.querySelector('[data-back]'))
    version = 2
    await click(host.querySelector('.ws-head [aria-label="Refresh"]') as HTMLButtonElement)
    await click(row('notes.md'))
    await click(button('Edit'))
    await type('replacement draft')

    holdSaves = false
    act(() => heldSave!())
    await settle()
    expect(host.querySelector<HTMLTextAreaElement>('.ws-editor')?.value).toBe('replacement draft')
    await click(button('Save'))
    expect(saves[1]).toMatchObject({ content: 'replacement draft', expected_mtime: 2 })
    act(() => root.unmount())
  })

  it('an immediate 409 asks to replace and saves the draft without the old guard', async () => {
    const { host, root, row, button, click, type } = await mountFolder()
    await click(row('notes.md'))
    await click(button('Edit'))
    await type('first draft')

    saveCode = 409
    await click(button('Save'))
    expect(asksReplace()).toBe(true)
    expect(saves).toHaveLength(2)
    expect(saves[0]).toMatchObject({ content: 'first draft', expected_mtime: 1 })
    expect(saves[1]).toMatchObject({ content: 'first draft' })
    expect((saves[1] as { expected_mtime?: number }).expected_mtime).toBeUndefined()
    expect(shown(host)).toContain('first draft')
    act(() => root.unmount())
  })

  it('a 409 confirmation saves the draft as it stands when confirmed, not the one saved before', async () => {
    const { host, root, row, button, click, type } = await mountFolder()
    await click(row('notes.md'))
    await click(button('Edit'))
    await type('first draft')

    holdSaves = true
    saveCode = 409
    await click(button('Save'))
    expect(heldSave).not.toBeNull()
    // Typed while the save waited, and again while its Replace question waits.
    await type('second draft')
    holdSaves = false
    holdAsk = true
    act(() => heldSave!())
    await settle()
    expect(asksReplace()).toBe(true)
    expect(heldAsk).not.toBeNull()

    await type('third draft')
    act(() => heldAsk!(true))
    await settle()
    expect(saves).toHaveLength(2)
    expect(saves[1]).toMatchObject({ content: 'third draft' })
    expect((saves[1] as { expected_mtime?: number }).expected_mtime).toBeUndefined()
    expect(shown(host)).toContain('third draft')
    act(() => root.unmount())
  })

  it('a held 409 after its tab was closed and reopened neither prompts nor replaces the new draft', async () => {
    const { host, root, row, button, tabs, click, type } = await mountFolder()
    await click(row('notes.md'))
    await click(host.querySelector('[data-back]'))
    await click(row('notes.txt'))
    await click(tabs().find(tab => tab.textContent?.includes('notes.md')))
    await click(button('Edit'))
    await type('old draft')

    holdSaves = true
    saveCode = 409
    await click(button('Save'))
    expect(heldSave).not.toBeNull()

    await click(host.querySelector('.ws-tab.on .ws-tab-close'))
    await click(host.querySelector('[data-back]'))
    version = 2
    await click(host.querySelector('.ws-head [aria-label="Refresh"]') as HTMLButtonElement)
    await click(row('notes.md'))
    await click(button('Edit'))
    await type('replacement draft')

    const askedBefore = asked.length
    holdSaves = false
    act(() => heldSave!())
    await settle()
    expect(asked.slice(askedBefore).some(message => message.includes('Replace it with your changes?'))).toBe(false)
    expect(saves).toHaveLength(1)
    expect(host.querySelector<HTMLTextAreaElement>('.ws-editor')?.value).toBe('replacement draft')
    await click(button('Save'))
    expect(saves[1]).toMatchObject({ content: 'replacement draft', expected_mtime: 2 })
    act(() => root.unmount())
  })

  it('a 409 confirmation after its tab was closed and reopened does not replace the new draft', async () => {
    const { host, root, row, button, tabs, click, type } = await mountFolder()
    await click(row('notes.md'))
    await click(host.querySelector('[data-back]'))
    await click(row('notes.txt'))
    await click(tabs().find(tab => tab.textContent?.includes('notes.md')))
    await click(button('Edit'))
    await type('old draft')

    holdSaves = true
    saveCode = 409
    await click(button('Save'))
    expect(heldSave).not.toBeNull()
    holdSaves = false
    holdAsk = true
    act(() => heldSave!())
    await settle()
    expect(asksReplace()).toBe(true)
    expect(heldAsk).not.toBeNull()

    // While the conflict question waits, leave that tab and open the file
    // again with a new draft. The discard question answers at once.
    holdAsk = false
    await click(host.querySelector('.ws-tab.on .ws-tab-close'))
    await click(host.querySelector('[data-back]'))
    version = 2
    await click(host.querySelector('.ws-head [aria-label="Refresh"]') as HTMLButtonElement)
    await click(row('notes.md'))
    await click(button('Edit'))
    await type('replacement draft')

    act(() => heldAsk!(true))
    await settle()
    expect(saves).toHaveLength(1)
    expect(host.querySelector<HTMLTextAreaElement>('.ws-editor')?.value).toBe('replacement draft')
    act(() => root.unmount())
  })
})
