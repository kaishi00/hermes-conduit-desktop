// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { createDemoBridge } from '../src/renderer/demo/bridge'

afterEach(() => vi.unstubAllGlobals())

function press(key: string, modifiers: KeyboardEventInit = { metaKey: true }) {
  const event = new KeyboardEvent('keydown', { key, cancelable: true, ...modifiers })
  window.dispatchEvent(event)
  return event.defaultPrevented
}

it('delivers Mac menu shortcuts once to each subscriber and stops on the last unsubscribe', () => {
  vi.stubGlobal('navigator', { platform: 'MacIntel' })
  const demo = createDemoBridge()
  const chat = vi.fn()
  const app = vi.fn()
  const offChat = demo.onMenu(chat)
  const offApp = demo.onMenu(app)
  expect(press(',')).toBe(true)
  expect(chat.mock.calls).toEqual([['settings']])
  offChat()
  expect(press('k', { metaKey: true, repeat: true })).toBe(true)
  expect(press('k', { ctrlKey: true })).toBe(false)
  expect(press('t', { metaKey: true, altKey: true })).toBe(false)
  expect(press('/')).toBe(true)
  expect(press('k')).toBe(true)
  expect(app.mock.calls).toEqual([['settings'], ['shortcuts'], ['palette']])
  expect(chat).toHaveBeenCalledTimes(1)
  offApp()
  expect(press(',')).toBe(false)
})

it('leaves other platforms to the renderer', () => {
  vi.stubGlobal('navigator', { platform: 'Linux x86_64' })
  const app = vi.fn()
  const off = createDemoBridge().onMenu(app)
  expect(press(',', { ctrlKey: true })).toBe(false)
  expect(press(',')).toBe(false)
  expect(app).not.toHaveBeenCalled()
  off()
})
