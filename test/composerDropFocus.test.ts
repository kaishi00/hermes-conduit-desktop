// @vitest-environment happy-dom
import { act, createElement, createRef } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { settle } from './hookHarness'

vi.mock('../src/renderer/src/gateway', () => ({
  gateway: {
    http: async (_method: string, path: string) =>
      path.startsWith('/api/fs/read-data-url')
        ? { dataUrl: 'data:image/png;base64,aW1hZ2U=' }
        : { entries: [
            { name: 'report draft.txt', path: '/work/report draft.txt' },
            { name: 'photo.png', path: '/work/photo.png' },
            { name: 'examples', path: '/work/examples', isDirectory: true },
            { name: 'README', path: '/README' }
          ] }
  }
}))

beforeEach(() => {
  localStorage.clear()
  ;(window as unknown as { conduit: unknown }).conduit = {}
})

async function draw(withFolder = false) {
  const path = '../src/renderer/src/components/Composer'
  const { Composer } = (await import(/* @vite-ignore */ path)) as { Composer: unknown }
  const filesPath = '../src/renderer/src/components/FilesPanel'
  const { FilesPanel } = withFolder ? await import(/* @vite-ignore */ filesPath) : { FilesPanel: null }
  const zone = createRef<HTMLDivElement>()
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const onSend = vi.fn(async (text: string) => text === '/help')
  const render = (focusKey = withFolder ? 'workspace-reference-test' : 'chat-1', canReferenceWorkspace = withFolder, disabled = false) => act(() =>
    root.render(
      createElement(
        'div',
        { ref: zone },
        createElement(Composer as never, {
          placeholder: 'Message',
          running: false,
          disabled,
          onSend,
          onStop: () => undefined,
          focusKey,
          canAttach: true,
          canReferenceWorkspace,
          dropZone: zone
        } as never),
        FilesPanel ? createElement(FilesPanel, { root: '/work', refreshKey: 0, onInsertPath: () => {}, onClose: () => {} }) : null
      )
    )
  )
  render()
  await settle()
  return { host, root, zone: zone.current!, onSend, render }
}

function dropFile(zone: HTMLDivElement, file: File) {
  const event = new Event('drop', { bubbles: true, cancelable: true }) as Event & { dataTransfer: unknown }
  event.dataTransfer = { types: ['Files'], files: [file], dropEffect: 'none' }
  act(() => zone.dispatchEvent(event))
}

describe('a file dropped into a chat leaves the caret in the composer (desktop#932)', () => {
  it('focuses the composer and keeps the insertion point after a dropped file', async () => {
    const { host, root, zone } = await draw()
    const field = host.querySelector<HTMLTextAreaElement>('#composer-input')!
    act(() => {
      field.focus()
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
      setter.call(field, 'hello')
      field.setSelectionRange(5, 5)
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await settle()
    field.blur()
    expect(document.activeElement).not.toBe(field)
    dropFile(zone, new File(['a note'], 'note.txt', { type: 'text/plain' }))
    await settle()
    await new Promise(resolve => setTimeout(resolve, 20))
    await settle()
    expect(host.querySelector('.staged-chip')?.textContent).toContain('note.txt')
    const after = host.querySelector<HTMLTextAreaElement>('#composer-input')!
    expect(document.activeElement).toBe(after)
    expect(after.selectionStart).toBe(5)
    act(() => root.unmount())
  })

  it('keeps a selected range instead of collapsing it to a caret', async () => {
    const { host, root, zone } = await draw()
    const field = host.querySelector<HTMLTextAreaElement>('#composer-input')!
    act(() => {
      field.focus()
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
      setter.call(field, 'hello')
      field.setSelectionRange(2, 5)
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await settle()
    field.setSelectionRange(2, 5)
    dropFile(zone, new File(['a note'], 'note.txt', { type: 'text/plain' }))
    await settle()
    await new Promise(resolve => setTimeout(resolve, 20))
    await settle()
    const after = host.querySelector<HTMLTextAreaElement>('#composer-input')!
    expect(document.activeElement).toBe(after)
    expect(after.selectionStart).toBe(2)
    expect(after.selectionEnd).toBe(5)
    act(() => root.unmount())
  })
})

it('keeps workspace drops as named references through chat changes and a refused send (desktop#1243)', async () => {
  const { host, root, onSend, render } = await draw(true)
  const field = host.querySelector<HTMLTextAreaElement>('#composer-input')!
  const rows = [...host.querySelectorAll('.ws-tree .ws-row')]
  const drop = (name: string, allowed = true, disabled = false) => {
    const row = rows.find(element => element.textContent?.includes(name))!
    const dataTransfer = new DataTransfer()
    const drag = (type: string) => Object.assign(new Event(type, { bubbles: true, cancelable: true }), { dataTransfer })
    act(() => {
      row.dispatchEvent(drag('dragstart'))
      expect(dataTransfer.getData('text/plain')).toContain(name)
      field.dispatchEvent(drag('dragover'))
    })
    expect(host.querySelector('.drop-hint')?.textContent ?? '').toBe(allowed && !disabled ? 'Drop to reference' : '')
    act(() => {
      expect(field.dispatchEvent(drag('drop'))).toBe(false)
      row.dispatchEvent(drag('dragend'))
    })
    expect(host.querySelector('.drop-hint')).toBeNull()
  }
  render(undefined, false)
  drop('photo.png', false)
  render(undefined, true, true)
  drop('photo.png', true, true)
  render()
  drop('report draft.txt')
  drop('photo.png')
  drop('examples')
  await settle()
  const chips = () => [...host.querySelectorAll('.staged-chip')]
  expect(chips().map(chip => chip.querySelector('.staged-name')?.textContent)).toEqual(['report draft.txt', 'photo.png', 'examples'])
  expect(chips().every(chip => chip.textContent?.includes('Reference'))).toBe(true)
  expect(chips()[1].querySelector('img')).not.toBeNull()
  expect(field.value).toBe('')
  render('chat-2')
  await settle()
  expect(chips()).toHaveLength(0)
  render()
  await settle()
  expect(chips()).toHaveLength(3)
  const send = () => act(() => host.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!.click())
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, '/help')
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
  send()
  await settle()
  expect(onSend).toHaveBeenLastCalledWith('/help', [])
  expect(chips()).toHaveLength(3)
  const removePhoto = host.querySelector<HTMLButtonElement>('[aria-label="Remove photo.png"]')!
  act(() => {
    removePhoto.focus()
    removePhoto.click()
  })
  expect(document.activeElement).toBe(field)
  send()
  await settle()
  expect(onSend).toHaveBeenCalledWith('`/work/report draft.txt`\n/work/examples', [])
  expect(chips()).toHaveLength(2)
  act(() => {
    host.querySelector<HTMLButtonElement>('[aria-label="Remove report draft.txt"]')!.click()
    host.querySelector<HTMLButtonElement>('[aria-label="Remove examples"]')!.click()
  })
  drop('README')
  onSend.mockClear()
  onSend.mockResolvedValueOnce(true)
  send()
  await settle()
  expect(onSend).toHaveBeenCalledExactlyOnceWith('`/README`', [])
  expect(chips()).toHaveLength(0)
  drop('examples')
  dropFile(host.querySelector<HTMLDivElement>('.composer')!, new File(['note'], 'note.txt', { type: 'text/plain' }))
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)) })
  expect(chips().map(chip => chip.querySelector('.staged-name')?.textContent)).toEqual(['note.txt', 'examples'])
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, '/help')
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
  onSend.mockResolvedValueOnce(true)
  send()
  await settle()
  expect(onSend).toHaveBeenLastCalledWith('/help\n/work/examples', [expect.objectContaining({ name: 'note.txt' })])
  expect(chips()).toHaveLength(0)
  act(() => root.unmount())
  host.remove()
})
