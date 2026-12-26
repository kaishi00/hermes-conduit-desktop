// @vitest-environment happy-dom
import { act, createElement, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { settle } from './hookHarness'
import { composerDrafts, draftStoreKey } from '../src/renderer/src/state/composerDrafts'

// A dictation's live words show in the message box, gray, and are only the draft's once it ends. The microphone is
// played here: `partial` is Hermes' next live words, `final` its last ones (null: they didn't come, so it uploads).
type Options = { live: { onPartial: (words: string) => void }; onCapped: (recording: unknown) => void }
const mic = {
  options: null as Options | null,
  seconds: 5,
  set: (_: boolean) => undefined as void,
  final: (_: string | null) => undefined as void,
  cancelled: 0,
  /** Hermes heard all of it: false once its live words stopped before the recording did. */
  heard: true
}
const audio = () => ({ blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/webm' }), mime: 'audio/webm', duration: mic.seconds })
vi.mock('../src/renderer/src/state/useRecorder', () => ({
  useRecorder: () => {
    const [recording, setRecording] = useState(false)
    mic.set = setRecording
    return {
      recording,
      elapsed: 0,
      onLevel: () => () => undefined,
      error: null,
      start: async (options: Options) => {
        mic.options = options
        setRecording(true)
        return true
      },
      stop: async () => {
        setRecording(false)
        return mic.heard ? { ...audio(), live: new Promise<string | null>(resolve => (mic.final = resolve)) } : audio()
      },
      letGo: async () => {
        setRecording(false)
        return { ...audio(), heard: mic.heard }
      },
      cancel: () => {
        mic.cancelled++
        setRecording(false)
      },
      clearError: () => undefined
    }
  }
}))
let upload: () => Promise<string> = async () => ''
vi.mock('../src/renderer/src/state/voice', async original => ({
  ...(await original<typeof import('../src/renderer/src/state/voice')>()),
  transcribe: () => upload()
}))

let root: Root
let host: HTMLElement
let sent: unknown[][] = []
let clips: import('../src/renderer/src/state/dictationClips').ClipInbox
const key = (chat: string) => draftStoreKey('', chat)
const box = () => host.querySelector('textarea')!
const gray = () => host.querySelector('.composer-ink span')?.textContent ?? null
const strip = () => host.querySelector('.voice-strip')
const button = (name: string) => [...host.querySelectorAll('button')].find(b => b.textContent === name || b.getAttribute('aria-label') === name)!
const wait = async () => {
  for (let i = 0; i < 4; i++) {
    await act(async () => void (await new Promise(resolve => setTimeout(resolve, 5))))
    await settle()
  }
}
const click = async (name: string) => {
  act(() => button(name).click())
  await wait()
}
const partial = (words: string) => act(() => mic.options!.live.onPartial(words))
const final = async (words: string | null) => {
  act(() => mic.final(words))
  await wait()
}
/** The box as the person leaves it after a change of theirs. */
const type = async (value: string, caret = value.length) => {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box(), value)
    box().setSelectionRange(caret, caret)
    box().dispatchEvent(new Event('input', { bubbles: true }))
  })
  await settle()
}
const press = async (init: KeyboardEventInit) => {
  act(() => void box().dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })))
  await wait()
}

async function show(chat: string, extra: object = {}) {
  const path = '../src/renderer/src/components/Composer'
  const { Composer, dictationClips } = (await import(/* @vite-ignore */ path)) as { Composer: unknown; dictationClips: typeof clips }
  clips = dictationClips
  act(() =>
    root.render(
      createElement(Composer as never, {
        placeholder: 'Message',
        running: false,
        disabled: false,
        onSend: (...args: unknown[]) => {
          sent.push(args)
          // As a send on a dashboard that doesn't write voice messages out itself (useChat.ts).
          ;(args[2] as { voiceWords?: { arrival?: { hear: () => void } } } | undefined)?.voiceWords?.arrival?.hear()
        },
        onStop: () => undefined,
        focusKey: chat,
        canAttach: true,
        voice: {},
        ...extra
      } as never)
    )
  )
  await settle()
}

let chats = 0
let chat = ''
beforeEach(async () => {
  localStorage.clear()
  ;(window as unknown as { conduit: unknown }).conduit = { platform: 'linux' }
  sent = []
  upload = async () => ''
  mic.seconds = 5
  mic.cancelled = 0
  mic.heard = true
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  chat = `chat-${++chats}`
  await show(chat)
})
afterEach(async () => {
  act(() => root.unmount())
  for (const clip of clips.offered('', '')) await clips.release(clip.id)
  document.body.innerHTML = ''
  delete (window as unknown as { conduit?: unknown }).conduit
})

describe('live words in the message box', () => {
  it('show gray in the box and nowhere in the bar, each update in place of the last', async () => {
    await type('Plan:')
    await click('Record')
    partial('find lunch')
    expect(box().value).toBe('Plan: find lunch')
    expect(gray()).toBe('find lunch')
    expect(strip()!.textContent).not.toContain('lunch')
    partial('find a place for lunch')
    expect(box().value).toBe('Plan: find a place for lunch')
    expect(gray()).toBe('find a place for lunch')
  })

  it('are never sent, kept or given to a plugin before the dictation ends', async () => {
    await type('Plan:')
    await click('Record')
    partial('find lunch')
    await press({ key: 'Enter', ctrlKey: false })
    await press({ key: 'Enter' })
    expect(sent).toEqual([])
    expect(composerDrafts.peek(key(chat))?.text).toBe('Plan:')
    expect(JSON.stringify({ ...localStorage })).not.toContain('find lunch')
    await final('Find lunch.')
    expect(composerDrafts.peek(key(chat))?.text).toBe('Plan: Find lunch.')
    expect(sent).toEqual([])
  })

  it('turn the normal colour on Dictate, and the final words replace them where they were said', async () => {
    await type('Meet at noon', 8)
    act(() => box().focus())
    await click('Record')
    partial('the pier at')
    await click('Dictate')
    expect(gray()).toBeNull()
    expect(box().value).toBe('Meet at the pier at noon')
    expect(composerDrafts.peek(key(chat))?.text).toBe('Meet at noon')
    await final('the old pier at')
    expect(box().value).toBe('Meet at the old pier at noon')
    expect(strip()).toBeNull()
    expect(clips.offered('', '')).toEqual([])
  })

  it('go on Cancel while it records, and one that comes late is not shown', async () => {
    await type('Typed')
    await click('Record')
    partial('some words')
    await click('Cancel')
    expect(box().value).toBe('Typed')
    partial('some words more')
    expect(box().value).toBe('Typed')
    expect(clips.offered('', '')).toEqual([])
  })

  it('do not come back after Cancel once Dictate was clicked; the recording stays for Retry', async () => {
    await type('Typed')
    await click('Record')
    partial('some words')
    await click('Dictate')
    await click('Cancel')
    expect(box().value).toBe('Typed')
    await final('Some words.')
    expect(box().value).toBe('Typed')
    expect(composerDrafts.peek(key(chat))?.text).toBe('Typed')
    expect(clips.offered('', '')).toHaveLength(1)
    upload = async () => 'Some words.'
    await click('Retry')
    expect(box().value).toBe('Typed Some words.')
    expect(clips.offered('', '')).toEqual([])
  })

  it('stay when the person types, which ends the dictation', async () => {
    await click('Record')
    partial('some words')
    await type('some words!')
    expect(box().value).toBe('some words!')
    expect(gray()).toBeNull()
    expect(strip()).toBeNull()
    partial('late')
    expect(box().value).toBe('some words!')
    expect(composerDrafts.peek(key(chat))?.text).toBe('some words!')
    expect(clips.offered('', '')).toEqual([])
  })

  it('stay when the person types after Dictate, and the final words are let go', async () => {
    await click('Record')
    partial('some words')
    await click('Dictate')
    await type('some words, edited')
    expect(strip()).toBeNull()
    await final('Some words.')
    expect(box().value).toBe('some words, edited')
    expect(clips.offered('', '')).toEqual([])
  })

  it('that had not come yet when the person types: the recording is kept from 2 seconds', async () => {
    await click('Record')
    await type('x')
    expect(strip()).toBeNull()
    expect(clips.offered('', '')).toHaveLength(1)
    await clips.release(clips.offered('', '')[0]!.id)
    mic.seconds = 1
    await click('Record')
    await type('xy')
    await wait()
    expect(clips.offered('', '')).toEqual([])
  })

  it('that stopped coming partway stay when the person types or leaves, with the recording kept for the rest', async () => {
    mic.heard = false
    await type('Plan:')
    await click('Record')
    partial('the first part')
    await type('Plan: the first part!')
    await wait()
    expect(strip()).toBeNull()
    expect(clips.offered('', '')).toHaveLength(1)
    upload = async () => 'The first part and the rest'
    await click('Retry')
    expect(box().value).toBe('Plan: The first part and the rest!')
    expect(clips.offered('', '')).toEqual([])
    await click('Record')
    partial('one more')
    await show(`${chat}-other`)
    await wait()
    expect(composerDrafts.peek(key(chat))?.text).toBe('Plan: The first part and the rest one more!')
    expect(clips.offered('', '')).toHaveLength(1)
  })

  it('that stopped coming partway keep the recording when the person types after Dictate, too', async () => {
    mic.heard = false
    let heard!: (words: string) => void
    upload = () => new Promise<string>(resolve => (heard = resolve))
    await click('Record')
    partial('the first part')
    await click('Dictate')
    expect(strip()!.textContent).toContain('Transcribing')
    await type('the first part, edited')
    expect(strip()).toBeNull()
    await act(async () => heard('The first part and the rest'))
    await wait()
    expect(box().value).toBe('the first part, edited')
    expect(clips.offered('', '')).toHaveLength(1)
  })

  it('that had not come yet after Dictate are waited for while the person types, and go in where it started', async () => {
    await type('One')
    await click('Record')
    await click('Dictate')
    await type('Zero. One')
    expect(strip()).not.toBeNull()
    await final('two')
    expect(box().value).toBe('Zero. One two')
  })

  it("stay in their own chat's draft when another opens, and in it when the composer closes", async () => {
    await type('Typed')
    await click('Record')
    partial('some words')
    await show(`${chat}-other`)
    expect(box().value).toBe('')
    expect(composerDrafts.peek(key(chat))?.text).toBe('Typed some words')
    expect(composerDrafts.peek(key(`${chat}-other`))).toBeNull()
    await show(chat)
    expect(box().value).toBe('Typed some words')
    await click('Record')
    partial('and more')
    act(() => root.unmount())
    expect(composerDrafts.peek(key(chat))?.text).toBe('Typed some words and more')
    root = createRoot(host)
    await show(chat)
  })

  it('that are final after another chat opened go to the chat they were said in', async () => {
    await type('Typed')
    await click('Record')
    partial('some words')
    await click('Dictate')
    await show(`${chat}-other`)
    expect(box().value).toBe('')
    await final('Some words.')
    expect(box().value).toBe('')
    expect(composerDrafts.peek(key(chat))?.text).toBe('Typed Some words.')
  })

  it("stay when transcribing fails, and Retry's replace them unless they were edited", async () => {
    upload = async () => Promise.reject(Object.assign(new Error('refused'), { code: 401 }))
    await click('Record')
    partial('some words')
    await click('Dictate')
    await final(null)
    expect(box().value).toBe('some words')
    expect(gray()).toBeNull()
    expect(host.textContent).toContain('refused')
    await type('some words and typed')
    upload = async () => 'Some better words'
    await click('Retry')
    expect(box().value).toBe('Some better words and typed')

    await type('')
    upload = async () => Promise.reject(Object.assign(new Error('refused'), { code: 401 }))
    await click('Record')
    partial('some words')
    await click('Dictate')
    await final(null)
    await type('some other words')
    upload = async () => 'Heard again'
    await click('Retry')
    expect(box().value).toBe('some other words Heard again')
  })

  it("leave the box for a voice message, which has the final words and not the gray ones", async () => {
    await type('Typed')
    await click('Record')
    partial('some wards')
    await press({ key: 'Enter', ctrlKey: true })
    expect(box().value).toBe('Typed')
    expect(sent).toHaveLength(1)
    await final('some words')
    const { voiceWords } = sent[0]![2] as { voiceWords: { words: Promise<string> } }
    expect(await voiceWords.words).toBe('some words')
    expect(JSON.stringify(sent[0]!.slice(0, 1))).not.toContain('wards')
    expect(box().value).toBe('Typed')
  })

  it('leave the box for a voice message sent while a reply runs, too', async () => {
    await show(chat, { running: true })
    await type('Typed')
    await click('Record')
    partial('some words')
    await click('Send voice message')
    expect(sent).toHaveLength(1)
    expect(JSON.stringify(sent)).not.toContain('some words')
    expect(box().value).toBe('Typed')
    expect(gray()).toBeNull()
    await final('Some words.')
    const [, , extras] = sent[0] as [string, unknown, { voiceWords: { words: Promise<string> } }]
    expect(await extras.voiceWords.words).toBe('Some words.')
    expect(box().value).toBe('Typed')
  })

  it('move with the draft when another device changes it meanwhile', async () => {
    await type('Typed')
    await click('Record')
    partial('some words')
    act(() => composerDrafts.giveBack(key(chat), { text: 'Came back', attachments: [], quotes: [] }))
    await settle()
    expect(gray()).toBe('some words')
    await click('Dictate')
    await final('Some words.')
    expect(box().value).toContain('Typed Some words.')
    expect(box().value).toContain('Came back')
  })

  it('are finished, not dropped, when the recording stops at its longest', async () => {
    await click('Record')
    partial('some words')
    act(() => {
      mic.set(false)
      mic.options!.onCapped({ ...audio(), live: Promise.resolve('Some words.') })
    })
    await wait()
    expect(box().value).toBe('Some words.')
  })

  it('leave the caret to the next keystroke once they are gone or final', async () => {
    await type('Hello world', 5)
    act(() => box().focus())
    await click('Record')
    await click('Cancel')
    await type('Hello, world', 6)
    expect(box().selectionStart).toBe(6)

    await type('')
    await click('Record')
    partial('meet at the pier')
    await click('Dictate')
    await final('meet at the pier')
    await wait()
    await type('meet at athe pier', 9)
    expect(box().selectionStart).toBe(9)
  })

  it('leave the caret where someone is writing when they come, and by the text around them when they go', async () => {
    await type('One')
    act(() => box().focus())
    await click('Record')
    await click('Dictate')
    await type('ZeOne', 2)
    await final('two')
    await wait()
    expect(box().value).toBe('ZeOne two')
    expect(box().selectionStart).toBe(2)

    await type('Meet at noon', 8)
    await click('Record')
    partial('the pier at')
    expect(box().selectionStart).toBe(19)
    await click('Cancel')
    expect(box().value).toBe('Meet at noon')
    expect(box().selectionStart).toBe(8)
  })

  it("are not written over someone's own words by a Retry, nor added twice", async () => {
    upload = async () => Promise.reject(Object.assign(new Error('refused'), { code: 401 }))
    await click('Record')
    partial('I')
    await click('Dictate')
    await final(null)
    await type('')
    await type('Then I left')
    upload = async () => 'I want lunch'
    await click('Retry')
    expect(box().value).toBe('Then I left I want lunch')

    await type('')
    const answers: ((words: string) => void)[] = []
    upload = () => new Promise(resolve => answers.push(resolve))
    await click('Record')
    await click('Dictate')
    await final(null)
    await click('Cancel')
    await click('Retry')
    answers[0]!('words')
    await wait()
    expect(clips.offered('', '')).toHaveLength(1)
    expect(button('Retry')).toBeUndefined()
    answers[1]!('words')
    await wait()
    expect(box().value).toBe('words')
    expect(clips.offered('', '')).toEqual([])
  })

  it('let Retry go on for other recordings after typing ended their wait', async () => {
    upload = async () => Promise.reject(Object.assign(new Error('refused'), { code: 401 }))
    await click('Record')
    await click('Dictate')
    await final(null)
    await click('Record')
    partial('some words')
    await click('Dictate')
    await type('some words!')
    expect((button('Retry') as HTMLButtonElement).disabled).toBe(false)
  })

  it("never cost a draft its words when a quote comes with a chat's opening", async () => {
    await type('Here')
    await show(`${chat}-other`)
    await type('There')
    await show(chat, { quote: { id: 1, insert: 'https://example.com' } })
    expect(box().value).toContain('https://example.com')
    expect(box().value).toContain('Here')
    expect(composerDrafts.peek(key(`${chat}-other`))?.text).toBe('There')
  })

  /** The recorder stops by itself, at the longest a recording runs. */
  const reachLimit = async () => {
    act(() => {
      mic.set(false)
      mic.options!.onCapped({ ...audio(), live: new Promise<string | null>(resolve => (mic.final = resolve)) })
    })
    await wait()
  }

  it('get their last ones when a recording reaches its longest, as after Dictate, and send nothing', async () => {
    await click('Record')
    partial('all of it')
    await reachLimit()
    expect(gray()).toBeNull()
    expect(box().value).toBe('all of it')
    expect(strip()!.textContent).toContain('Transcribing')
    await final('All of it.')
    expect(box().value).toBe('All of it.')
    expect(clips.offered('', '')).toEqual([])
    expect(sent).toEqual([])
  })

  it('stay, with the recording kept for Retry, when the last ones fail at that limit', async () => {
    upload = async () => Promise.reject(Object.assign(new Error('refused'), { code: 401 }))
    await click('Record')
    partial('all of it')
    await reachLimit()
    await final(null)
    expect(gray()).toBeNull()
    expect(box().value).toBe('all of it')
    expect(clips.offered('', '')).toHaveLength(1)
    upload = async () => 'All of it.'
    await click('Retry')
    expect(box().value).toBe('All of it.')
    expect(clips.offered('', '')).toEqual([])
    expect(sent).toEqual([])
  })

  it('stay where nothing was recorded to send on', async () => {
    await type('Hello world', 5)
    act(() => box().focus())
    await click('Record')
    partial('out there')
    await act(async () => mic.set(false))
    await wait()
    expect(gray()).toBeNull()
    expect(strip()).toBeNull()
    expect(box().value).toBe('Hello out there world')
    expect(box().selectionStart).toBe('Hello out there'.length)
  })

  it('make room in a small window from the start of the recording until they go', async () => {
    const room: boolean[] = []
    await show(chat, { onStagedChange: (staged: boolean) => void room.push(staged) })
    expect(room.at(-1)).toBe(false)
    await click('Record')
    expect(room.at(-1)).toBe(true)
    partial('all of it')
    await click('Cancel')
    expect(room.at(-1)).toBe(false)
    room.length = 0
    await click('Record')
    partial('all of it')
    await click('Dictate')
    await final('All of it.')
    // Kept throughout: the buttons go, and the words still fill the box.
    expect(room).toEqual([true])
    await type('')
    expect(room.at(-1)).toBe(false)
    // A recording kept for Retry keeps it too, with no words in the box.
    await click('Record')
    partial('all of it')
    await click('Dictate')
    await click('Cancel')
    await final('All of it.')
    expect(box().value).toBe('')
    expect(clips.offered('', '')).toHaveLength(1)
    expect(room.at(-1)).toBe(true)
    await act(async () => clips.release(clips.offered('', '')[0]!.id))
    await settle()
    expect(room.at(-1)).toBe(false)
  })

  it('are not sent with a suggested reply picked while they show', async () => {
    const replies: string[] = []
    await show(chat, { replies: ['Yes, please'], onSuggestion: (text: string) => void replies.push(text) })
    await click('Record')
    partial('some words')
    await act(async () => void (await new Promise(resolve => setTimeout(resolve, 450))))
    await press({ key: '1', code: 'Digit1', altKey: true })
    expect(replies).toEqual(['Yes, please'])
    expect(sent).toEqual([])
    expect(gray()).toBe('some words')
  })

  it('leave the focus where a click on the microphone puts it, unless it is in the box', async () => {
    const down = () => {
      const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
      button('Record').dispatchEvent(event)
      return event.defaultPrevented
    }
    act(() => box().blur())
    expect(down()).toBe(false)
    act(() => box().focus())
    expect(down()).toBe(true)
  })

  it('offer no / or @ list and recall nothing while they show', async () => {
    const commands = [{ name: 'help', description: 'Help' }]
    await show(chat, { commands })
    await type('/he')
    expect(host.querySelector('[role="listbox"]')).not.toBeNull()
    await click('Record')
    partial('some words')
    expect(host.querySelector('[role="listbox"]')).toBeNull()
  })
})
