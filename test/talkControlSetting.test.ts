// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { LocalTalkEvent, PcControlState } from '../src/shared/ipc'
import { Executor, type DriverClient } from '../src/main/pcExecutor'
import { expectAccessible } from './axe'
import { runTalk } from '../src/main/talkClick'

let host: HTMLElement
let root: Root
let report: (event: LocalTalkEvent) => void
let stopped: () => void
let mountPanel: (address?: string, profile?: string) => Promise<void>
const speech = vi.fn<(id: string, action: string, scope?: string, keep?: boolean) => void>()
const talk = vi.fn()
const getButton = (label: string) => [...host.querySelectorAll('button')].find(button => button.textContent === label)!
const key = (kind: string, name = ' ') => new KeyboardEvent(kind, { key: name, bubbles: true, cancelable: true })
const sendKey = (b: HTMLButtonElement, kind: string, name?: string) => act(() => void b.dispatchEvent(key(kind, name)))
const draft = () => host.querySelector('textarea')!.value
const app = (name: string) => act(() => {
  const input = host.querySelector<HTMLInputElement>('input[placeholder=Safari]')!
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, name)
  input.dispatchEvent(new Event('input', { bubbles: true }))
})

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  speech.mockClear()
  talk.mockReset()
  talk.mockImplementation(async ({ mode }) => ({
    ok: true, route: 'instant', mode, steps: [{ verdict: 'allow', action: { action: 'scroll' } }], message: 'Scroll down'
  }))
  ;(window as unknown as { conduit: unknown }).conduit = {
    wake: { localTalk: speech, onLocalTalk: (listener: typeof report) => { report = listener; return () => { if (report === listener) report = () => {} } } },
    pcControl: { talk, onStopped: (listener: () => void) => { stopped = listener; return () => { if (stopped === listener) stopped = () => {} } } }
  }
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  const path = '../src/renderer/src/components/PcControlSetting'
  const { PcControlSetting } = await import(/* @vite-ignore */ path)
  const state: PcControlState = { id: 'fixture', on: true, driver: 'ready', platform: 'mac', active: null, progress: 0, name: '', shownName: 'Fixture', bots: [], stopKeys: '', stops: 0 }
  mountPanel = (address = 'https://first.invalid', profile = 'default') => act(async () => root.render(createElement(PcControlSetting, { state, bots: [], host: address, profile })))
  await mountPanel()
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

it('returns a held take only to the draft; Preview and an explicit Run remain separate actions', async () => {
  app('Safari')
  expect(speech).not.toHaveBeenCalled()
  const mic = getButton('Hold to talk')
  sendKey(mic, 'keydown')
  const id = speech.mock.calls[0][0]
  expect(mic.textContent).toBe('Opening local speech…')
  act(() => report({ id, kind: 'words', text: 'earlier endpoint' }))
  expect(draft()).toBe('')
  act(() => report({ id, kind: 'listening' }))
  sendKey(mic, 'keyup', 'Enter')
  expect(speech.mock.calls.map(c => c.slice(0,2))).toEqual([[id, 'hold']])
  sendKey(mic, 'keyup')
  expect(speech.mock.calls.map(c => c.slice(0,2))).toEqual([[id, 'hold'], [id, 'release']])
  act(() => report({ id, kind: 'words', text: 'scroll down' }))
  expect(draft()).toBe('scroll down')
  expect(talk).not.toHaveBeenCalled()
  expect(getButton('Run').disabled).toBe(true)
  await act(async () => { getButton('Preview').click() })
  expect(talk.mock.calls).toEqual([[{ text: 'scroll down', app: 'Safari', mode: 'dry-run' }]])
  await act(async () => { getButton('Run').click() })
  expect(talk.mock.calls[1]).toEqual([{ text: 'scroll down', app: 'Safari', mode: 'live' }])
})

it('handles missing local capability without fallback, cancels early release, and rejects stale takes after retargeting', () => {
  app('Safari')
  const mic = getButton('Hold to talk')
  sendKey(mic, 'keydown')
  const first = speech.mock.calls.at(-1)![0]
  act(() => report({ id: first, kind: 'ended', reason: 'missing' }))
  expect(host.textContent).toContain('Install a speech model in Wake phrase')
  expect(talk).not.toHaveBeenCalled()
  sendKey(mic, 'keydown')
  const second = speech.mock.calls.at(-1)![0]
  sendKey(mic, 'keyup')
  expect(speech.mock.calls.at(-1)).toEqual([second, 'cancel'])
  sendKey(mic, 'keydown')
  const third = speech.mock.calls.at(-1)![0]
  act(() => report({ id: third, kind: 'listening' }))
  sendKey(mic, 'keyup')
  app('Finder')
  expect(host.querySelector('[role=status]')?.textContent).toBe('Target changed. Hold to talk again.')
  expect(speech.mock.calls.at(-1)).toEqual([third, 'cancel'])
  act(() => report({ id: third, kind: 'words', text: 'click this old control' }))
  expect(draft()).toBe('')
  expect(talk).not.toHaveBeenCalled()
})


it('keeps the model only after an explicit opt-in and clears it if the person turns it off', () => {
  const toggle = host.querySelector<HTMLInputElement>('input[type=checkbox]:not([role=switch])')!
  expect(toggle.checked).toBe(false)
  const mic = getButton('Hold to talk')
  act(() => toggle.click())
  sendKey(mic, 'keydown')
  const [id,action,scope,keep] = speech.mock.calls.at(-1)!
  expect([action,keep]).toEqual(['hold',true])
  act(() => report({id,kind:'listening'}))
  sendKey(mic, 'keyup')
  act(() => report({id,kind:'words',text:'click play preview'}))
  expect(talk).not.toHaveBeenCalled()
  act(() => toggle.click())
  expect(speech.mock.calls.at(-1)).toEqual([scope,'clear-warm',scope])
})


function releaseTake() {
  const mic = getButton('Hold to talk')
  sendKey(mic, 'keydown')
  const id = speech.mock.calls.at(-1)![0]
  act(() => report({ id, kind: 'listening' }))
  sendKey(mic, 'keyup')
  return id
}

function editDraft(text: string) {
  const field = host.querySelector('textarea')!
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, text)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

it.each(['early release', 'missing model', 'interruption', 'cancel', 'silence', 'Stop', 'success'])(
  'keeps an edit until fresh words arrive and never restores a previous Preview on %s',
  async outcome => {
    app('Fixture app')
    const edit = '  scroll up  '
    editDraft(edit)
    await act(async () => getButton('Preview').click())
    expect(getButton('Run').disabled).toBe(false)
    talk.mockClear()

    const mic = getButton('Hold to talk')
    sendKey(mic, 'keydown')
    const id = speech.mock.calls[0][0]
    expect(getButton('Run').disabled).toBe(true)
    expect(getButton('Preview').disabled).toBe(true)
    if (outcome === 'early release') sendKey(mic, 'keyup')
    else if (outcome === 'missing model') act(() => report({ id, kind: 'ended', reason: 'missing' }))
    else {
      act(() => report({ id, kind: 'listening' }))
      sendKey(mic, 'keyup')
      if (outcome === 'cancel') act(() => getButton('Cancel').click())
      else if (outcome === 'Stop') act(() => stopped())
      else if (outcome === 'interruption') act(() => report({ id, kind: 'ended', reason: 'interrupted' }))
      else act(() => report({ id, kind: 'words', text: outcome === 'silence' ? '   ' : 'scroll down' }))
    }
    act(() => report({ id, kind: 'words', text: 'late result' }))
    expect(host.querySelector('textarea')!.disabled).toBe(false)
    expect(getButton('Run').disabled).toBe(true)
    expect(talk).not.toHaveBeenCalled()
    expect(draft()).toBe(outcome === 'success' ? 'scroll down' : edit)
  }
)

it('drops both the draft and the pending take when the profile changes on the same dashboard', async () => {
  app('Fixture app')
  editDraft('scroll up')
  const id = releaseTake()
  const previous = report
  await mountPanel('https://first.invalid', 'work')
  expect(speech.mock.calls.at(-1)).toEqual([id, 'cancel'])
  act(() => previous({ id, kind: 'words', text: 'old words' }))
  act(() => report({ id, kind: 'words', text: 'old words' }))
  expect(draft()).toBe('')
  expect(getButton('Run').disabled).toBe(true)
  expect(talk).not.toHaveBeenCalled()
})

it('drops a pending local take and its warm scope on host switch and ignores the old result on the replacement panel', async () => {
  app('Fixture app')
  const toggle = host.querySelector<HTMLInputElement>('input[type=checkbox]:not([role=switch])')!
  act(() => toggle.click())
  editDraft('scroll up')
  const id = releaseTake()
  const scope = speech.mock.calls.find(c => c[0] === id && c[1] === 'hold')![2]!
  const previousReceiver = report
  await mountPanel('https://second.invalid')
  expect(speech.mock.calls.slice(-2)).toEqual([[id,'cancel'],[scope,'clear-warm',scope]])
  app('Replacement app')
  const next = releaseTake()
  act(() => previousReceiver({ id, kind: 'words', text: 'click old button' }))
  act(() => report({ id, kind: 'words', text: 'click old button' }))
  expect(draft()).toBe('')
  expect(getButton('Run').disabled).toBe(true)
  act(() => report({ id: next, kind: 'words', text: 'scroll down' }))
  expect(draft()).toBe('scroll down')
  expect(talk).not.toHaveBeenCalled()
})

it('invalidates the active take on Stop, ignores late results and clears any ready model', () => {
  app('Fixture app')
  const toggle = host.querySelector<HTMLInputElement>('input[type=checkbox]:not([role=switch])')!
  act(() => toggle.click())
  const id = releaseTake()
  const scope = speech.mock.calls.find(c => c[0] === id && c[1] === 'hold')![2]!
  act(() => stopped())
  expect(speech.mock.calls.slice(-2)).toEqual([[id,'cancel'],[scope,'clear-warm',scope]])
  act(() => report({ id, kind: 'words', text: 'click old button' }))
  expect(draft()).toBe('')
  expect(getButton('Run').disabled).toBe(true)
  expect(talk).not.toHaveBeenCalled()
})

it('keeps a take if only surrounding whitespace changed in the same target', async () => {
  app('Fixture app')
  const id = releaseTake()
  app(' Fixture app ')
  expect(getButton('Transcribing')).toBeTruthy()
  act(() => report({ id, kind: 'words', text: 'scroll down' }))
  expect(draft()).toBe('scroll down')
  expect(talk).not.toHaveBeenCalled()
  await act(async () => getButton('Preview').click())
  expect(talk.mock.calls).toEqual([[{ text: 'scroll down', app: 'Fixture app', mode: 'dry-run' }]])
})

it.each(['app', 'profile', 'dashboard'])('invalidates a spoken scroll preview on %s change', async scope => {
  const run = vi.fn(async () => ({ ok: true, app: 'Fixture app', width: 800, height: 600 }))
  talk.mockImplementation(({ text, app, mode }) => runTalk(text, {
    executor: { run }, session: 'fixture', platform: 'darwin', app, mode
  }))
  app('Fixture app')
  const id = releaseTake()
  act(() => report({ id, kind: 'words', text: 'scroll up by five' }))
  expect(draft()).toBe('scroll up by five')
  expect(talk).not.toHaveBeenCalled()
  expect(getButton('Run').disabled).toBe(true)
  await act(async () => getButton('Preview').click())
  expect(run.mock.calls).toEqual([['fixture', { action: 'capture', args: { mode: 'som', app: 'Fixture app' } }]])
  expect(host.querySelector('[role=status]')?.textContent).toContain('scroll up 5')
  expect(getButton('Run').disabled).toBe(false)
  if (scope === 'app') app('Another app')
  else if (scope === 'profile') await mountPanel('https://first.invalid', 'work')
  else await mountPanel('https://second.invalid')
  expect(draft()).toBe(scope === 'app' ? 'scroll up by five' : '')
  expect(getButton('Run').disabled).toBe(true)
  expect(talk).toHaveBeenCalledOnce()
})

it.each([
  ['scroll down to steps', '1', 'scroll down one step', 1],
  ['scroll up for steps', '2', 'scroll up two steps', 2],
  ['scroll down to pages', '3', 'scroll down three pages', 13],
  ['scroll down for times', '4', 'scroll down four times', 4],
  ['scroll up to times', '5', 'scroll up five times', 5],
  ['Scroll down to pages.', '2', 'scroll down two pages', 9],
  ['SCROLL UP FOR STEPS!', '3', 'scroll up three steps', 3],
  ['Scroll up to times', '4', 'scroll up four times', 4],
  ['scroll down for steps.', '1', 'scroll down one step', 1]
] as const)('offers an explicit edit for "%s" and waits for Preview', async (words, pick, corrected, amount) => {
  const run = vi.fn(async () => ({ ok: true, app: 'Fixture app', width: 800, height: 600 }))
  talk.mockImplementation(({ text, app, mode }) => runTalk(text, {
    executor: { run }, session: 'fixture', platform: 'darwin', app, mode
  }))
  app('Fixture app')
  const id = releaseTake()
  act(() => report({ id, kind: 'words', text: words }))
  expect(draft()).toBe(words)
  expect(getButton('Run').disabled).toBe(true)
  expect(getButton('Preview').disabled).toBe(true)
  const choices = ['1', '2', '3', '4', '5'].map(getButton)
  expect(choices.every(b => b.type === 'button' && !b.hasAttribute('aria-pressed'))).toBe(true)
  expect(getButton(pick).title).toBe(corrected)
  if (pick === '1') await expectAccessible(host)
  act(() => getButton(pick).click())
  expect(draft()).toBe(corrected)
  expect(document.activeElement).toBe(host.querySelector('textarea'))
  expect(getButton(pick)).toBeUndefined()
  expect(getButton('Run').disabled).toBe(true)
  expect(talk).not.toHaveBeenCalled()
  await act(async () => getButton('Preview').click())
  expect(talk.mock.calls).toEqual([[{ text: corrected, app: 'Fixture app', mode: 'dry-run' }]])
  expect(run.mock.calls).toEqual([['fixture', { action: 'capture', args: { mode: 'som', app: 'Fixture app' } }]])
  expect(host.querySelector('[role=status]')?.textContent).toContain('scroll ' + corrected.split(' ')[1] + ' ' + amount)
  expect(getButton('Run').disabled).toBe(false)
})

it('never suggests a count for unclear directions, targets, compound commands or valid input', () => {
  app('Fixture app')
  for (const text of [
    'screw up by five', 'screw up one step', 'scroll down to inflict play', 'scroll down to and click play',
    'scroll down to', 'scroll up for', 'scroll up to Settings', 'scroll down to pages in Mail',
    'scroll up or down to steps', 'click scroll down to steps', 'scroll down to pages?', 'scroll up two steps',
    'scroll down to steps\nclick Play', 'we scroll down to steps', 'Scroll up for steps?',
    'Scroll down to pages..', 'Scroll up for steps!!', 'Scroll down to pages,', 'Do not scroll down to pages.',
    'Scroll down to pages. Click Play', 'Scroll up for steps and scroll down.', 'Scroll up or down to pages.'
  ]) {
    editDraft(text)
    expect(getButton('1')).toBeUndefined()
    expect(getButton('Preview').disabled).toBe(false)
  }
  expect(talk).not.toHaveBeenCalled()
})

it('clears a stale preview on manual correction and drops the choices when recording or switching profiles', async () => {
  app('Fixture app')
  editDraft('scroll down')
  await act(async () => getButton('Preview').click())
  expect(getButton('Run').disabled).toBe(false)
  editDraft('Scroll up to pages.')
  expect(getButton('Run').disabled).toBe(true)
  expect(host.querySelector('[role=status]')?.textContent).not.toContain('Scroll down')
  expect(getButton('1')).toBeTruthy()
  const id = releaseTake()
  expect(getButton('1')).toBeUndefined()
  act(() => getButton('Cancel').click())
  act(() => report({ id, kind: 'words', text: 'scroll down' }))
  expect(draft()).toBe('Scroll up to pages.')
  expect(getButton('1')).toBeTruthy()
  expect(getButton('Run').disabled).toBe(true)
  const next = releaseTake()
  act(() => report({ id: next, kind: 'words', text: 'Scroll up for times!' }))
  expect(draft()).toBe('Scroll up for times!')
  expect(getButton('1')).toBeTruthy()
  await mountPanel('https://first.invalid', 'work')
  expect(getButton('1')).toBeUndefined()
  expect(draft()).toBe('')
  expect(getButton('Run').disabled).toBe(true)
  expect(talk).toHaveBeenCalledOnce()
})

it('does not enable Run for an arbitrary pointer result', async () => {
  app('Fixture app')
  const id = releaseTake()
  act(() => report({ id, kind: 'words', text: 'click here' }))
  talk.mockResolvedValueOnce({
    route: 'instant', mode: 'dry-run', ok: true, message: 'Dry run', steps: [{ verdict: 'allow', action: { action: 'click' } }]
  })
  await act(async () => getButton('Preview').click())
  expect(getButton('Run').disabled).toBe(true)
})

it('a local worker interruption returns to Hold and never uses a late result from its interrupted take', () => {
  app('Fixture app')
  const mic = getButton('Hold to talk')
  sendKey(mic, 'keydown')
  const interrupted = speech.mock.calls.at(-1)![0]
  act(() => report({ id: interrupted, kind: 'listening' }))
  act(() => report({ id: interrupted, kind: 'ended', reason: 'interrupted' }))
  expect(getButton('Hold to talk')).toBeTruthy()
  expect(host.querySelector('[role=status]')?.textContent).toContain('Local speech stopped')
  expect(draft()).toBe('')
  const next = releaseTake()
  act(() => report({ id: interrupted, kind: 'words', text: 'click wrong button' }))
  expect(draft()).toBe('')
  act(() => report({ id: next, kind: 'words', text: 'scroll down' }))
  expect(draft()).toBe('scroll down')
  expect(talk).not.toHaveBeenCalled()
})

// The mounted Talk entry goes through the real runner and executor, not a
// renderer-shaped result. The microphone, IPC authorization, and driver are inert.
it.each(['approve', 'decline', 'new front window', 'late Stop'] as const)(
  'uses the exact approved synthetic token from held speech (%s)',
  async outcome => {
    const target = { app_name: 'Fixture app', title: 'Player', pid: 43, window_id: 72, is_on_screen: true, z_index: 200, bounds: { x: 100, y: 100, width: 600, height: 400 } }
    const frame = { x: 140, y: 160, width: 120, height: 32 }
    let snapshots = 0
    let current = true
    const posted: Record<string, unknown>[] = []
    const driver: DriverClient = {
      async callTool(name, args) {
        if (name === 'list_windows') {
          if (snapshots === 3 && outcome === 'late Stop') current = false
          return { structuredContent: { windows: [
            target,
            ...(snapshots === 3 && outcome === 'new front window' ? [{ ...target, title: 'New player', window_id: 73, z_index: 201 }] : [])
          ] } }
        }
        if (name === 'get_window_state') {
          expect(args).toMatchObject({ include_screenshot: false, pid: 43, window_id: 72 })
          const snapshot = 's' + String(++snapshots).padStart(8, '0')
          const index = snapshots === 3 ? 19 : 7
          return { structuredContent: {
            pid: target.pid, window_id: target.window_id, app_name: target.app_name, window_title: target.title,
            snapshot_id: snapshot, truncated: false, elements: [
              { element_index: index, element_token: snapshot + ':' + index, role: 'AXButton', title: 'Play preview', label: 'Play preview', enabled: true, actions: ['AXPress'], frame }
            ]
          } }
        }
        if (name === 'click') {
          posted.push(args)
          return { structuredContent: { effect: 'unverifiable' } }
        }
        throw new Error('Unexpected mock driver tool: ' + name)
      }
    }
    const executor = new Executor(driver, 'darwin')
    const confirm = vi.fn(async () => {
      expect(posted).toEqual([])
      return outcome !== 'decline'
    })
    talk.mockImplementation(({ text, app, mode }) => runTalk(text, {
      executor, session: 'combined-review', platform: 'darwin', app, mode, confirm, stillCurrent: () => current
    }))
    app(target.app_name)
    const id = releaseTake()
    const words = process.env.CONDUIT_SYNTHETIC_TALK_WORDS ?? 'click play preview'
    expect(words).toBe('click play preview')
    act(() => report({ id, kind: 'words', text: words }))
    expect(draft()).toBe(words)
    expect(talk).not.toHaveBeenCalled()
    await act(async () => getButton('Preview').click())
    expect(confirm).not.toHaveBeenCalled()
    expect(posted).toEqual([])
    expect(getButton('Run').disabled).toBe(false)
    await act(async () => getButton('Run').click())
    expect(confirm).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ verdict: 'confirm' }), target.app_name, frame)
    expect(posted).toEqual(outcome === 'approve' ? [
      { element_token: 's00000003:19', button: 'left', action: 'press', delivery_mode: 'background', post_action_wait: 'none', session: 'combined-review-named' }
    ] : [])
    expect(host.querySelector('[role=status]')?.textContent).toMatch(
      outcome === 'approve' ? /requested/i : outcome === 'decline' ? /not confirmed/i : outcome === 'new front window' ? /changed/i : /stopped/i
    )
  }
)

it('explains a short hold before listening, preserves the draft and announces a fresh retry', async () => {
  const status = () => host.querySelector('[role=status]')?.textContent
  app('Safari')
  editDraft('scroll up')
  await act(async () => getButton('Preview').click())
  expect(getButton('Run').disabled).toBe(false)
  talk.mockClear()
  const mic = getButton('Hold to talk')
  sendKey(mic, 'keydown')
  const first = speech.mock.calls.at(-1)![0]
  sendKey(mic, 'keyup')
  expect(speech.mock.calls.at(-1)).toEqual([first, 'cancel'])
  act(() => report({ id: first, kind: 'listening' }))
  act(() => report({ id: first, kind: 'words', text: 'late' }))
  expect(status()).toBe('Released too early. Hold until “Listening” appears, then speak.')
  expect(draft()).toBe('scroll up')
  expect(getButton('Run').disabled).toBe(true)
  sendKey(mic, 'keydown', 'Enter')
  const next = speech.mock.calls.at(-1)![0]
  expect(status()).toBe('')
  act(() => report({ id: next, kind: 'listening' }))
  expect(status()).toBe('Listening')
  sendKey(mic, 'keyup', 'Enter')
  expect(status()).toBe('')
  act(() => report({ id: next, kind: 'words', text: 'scroll down' }))
  expect(draft()).toBe('scroll down')
  expect(getButton('Run').disabled).toBe(true)
  expect(talk).not.toHaveBeenCalled()
})

it('keeps explicit cancellation and silent audio distinct from premature release', () => {
  const mic = getButton('Hold to talk')
  sendKey(mic, 'keydown')
  sendKey(mic, 'keydown', 'Escape')
  sendKey(mic, 'keyup')
  expect(host.querySelector('[role=status]')?.textContent).toBe('')
  const id = releaseTake()
  act(() => report({ id, kind: 'words', text: '' }))
  expect(host.querySelector('[role=status]')?.textContent).toBe('No words heard. Hold to talk again.')
  expect(talk).not.toHaveBeenCalled()
})
