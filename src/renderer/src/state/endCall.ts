/**
 * The words that end a live call, after the phone's VoiceSpokenCommands.asksToEndCall: Conduit reads what the user
 * said itself, so a call closes even when the model hands the words over as a request or says nothing. Only a whole
 * utterance counts ("Okay, hang up please."), never one that only has the words in it ("Don't hang up", "hang up the
 * laundry reminder"). A goodbye inside a longer sentence is the model's to notice ("End call:", end_conversation).
 */
import { language, type Language } from '../../../shared/i18n'
import { HANG_UP_PHRASES } from './classicVoice'

/** The phone's built-in end phrases ("Built-in end conversation phrases" in its string catalog). */
const END_PHRASES: Record<Language, string> = {
  en: "goodbye|bye|end conversation|that's all",
  de: "tschüss|auf wiedersehen|gespräch beenden|das war's",
  es: 'adiós|chao|terminar conversación|eso es todo',
  fr: "au revoir|bye|terminer la conversation|c'est tout",
  id: 'sampai jumpa|dadah|akhiri percakapan|sudah cukup',
  it: 'arrivederci|ciao ciao|termina la conversazione|è tutto',
  ja: 'さようなら|バイバイ|じゃあね|会話を終了|以上です',
  ko: '안녕히 계세요|잘 있어|대화 종료|이제 됐어',
  pl: 'do widzenia|pa pa|zakończ rozmowę|to wszystko',
  'pt-BR': 'tchau|até logo|encerrar conversa|é só isso',
  ru: 'пока|до свидания|закончить разговор|это всё',
  tr: 'hoşça kal|görüşürüz|konuşmayı bitir|bu kadar',
  'zh-Hans': '再见|拜拜|结束对话|就这样吧',
  'zh-Hant': '再見|掰掰|拜拜|結束對話|就這樣吧'
}

/** Said around an end phrase ("okay, goodbye", "bye, thanks"), pairs ahead of their single words. */
const BEFORE = [['all', 'right'], ['thank', 'you'], ['ok'], ['okay'], ['alright'], ['thanks'], ['cool'], ['great'], ['well'], ['so'], ['please'], ['好的'], ['好'], ['谢谢']]
const AFTER = [['for', 'now'], ['thank', 'you'], ['thanks'], ['now'], ['then'], ['please'], ['谢谢']]

/** Words someone quotes aren't theirs to be taken at. */
const QUOTED = /["“”„«»「」『』]|^\s*['‘]/

/** The words without spaces, punctuation and courtesies: a transcript's "Good bye." is "goodbye". */
function spoken(text: string): string {
  const words = text.toLowerCase().replaceAll('’', "'").split(/(?:(?!')[\p{P}\s])+/u).map(word => word.replace(/^'+|'+$/g, '')).filter(Boolean)
  const strip = (courtesies: string[][], from: (length: number) => number): boolean => {
    const found = courtesies.find(each => words.length > each.length && each.every((word, i) => words[from(each.length) + i] === word))
    if (found) words.splice(from(found.length), found.length)
    return !!found
  }
  let more = true
  while (more) more = strip(BEFORE, () => 0) || strip(AFTER, length => words.length - length)
  return words.join('')
}

/** `text` is one to `limit` of `keys` back to back ("bye bye", "Bye. Goodbye."). */
function inSequence(text: string, keys: string[], limit = 3): boolean {
  return limit > 0 && keys.some(key => text.startsWith(key) && (text.length === key.length || inSequence(text.slice(key.length), keys, limit - 1)))
}

/** Whether a whole utterance asks to end the call. English counts in every language, as the calls always took it. */
export function asksToEndCall(utterance: string): boolean {
  if (QUOTED.test(utterance)) return false
  const said = spoken(utterance)
  if (!said) return false
  const phrases = [...END_PHRASES.en.split('|'), ...END_PHRASES[language()].split('|'), ...HANG_UP_PHRASES]
  return inSequence(said, phrases.map(spoken))
}

const SENTENCE_END = /[.!?。！？؟…]\s*$/

/** "Hang", "End the": the start of asking to hang up, before the rest is written. */
export function startsAHangUp(utterance: string): boolean {
  const said = utterance.toLowerCase().split(/[\p{P}\s]+/u).filter(Boolean)
  while (said.length > 1 && BEFORE.some(each => each.length === 1 && each[0] === said[0])) said.shift()
  return said.length > 0 && HANG_UP_PHRASES.some(phrase => {
    const words = phrase.split(' ')
    // Not "you can" or "go ahead": they answer things too.
    return /^(?:hang|end|close)$/.test(words[0]!) && said.length < words.length && said.every((word, i) => word === words[i])
  })
}

/** Whether words handed over before their turn ended may still turn into a hang-up, or out of one ("Hang up… the laundry"). */
export function mayGoOnToHangUp(open: string): boolean {
  return !SENTENCE_END.test(open) && (asksToEndCall(open) || startsAHangUp(open))
}

/** Whether the last words of a turn already handed over end the call: a goodbye of its own, after a finished sentence
 * or begun as a new one ("Check the weather" … "Goodbye."), else what they make of the words before them
 * ("Please don't" … "hang up."). */
export function tailEndsCall(tail: string, before: string): boolean {
  return asksToEndCall(SENTENCE_END.test(before) || /^\P{L}*\p{Lu}/u.test(tail) ? tail : `${before} ${tail}`)
}

/**
 * The words a handoff took on a call whose handoffs close the user's turn: ones begun soon after finish them, also
 * when the model spoke in between ("Please don't" … "Sure." … "hang up."), since transcription runs behind the audio.
 */
export class HandedOverWords {
  static readonly WINDOW_MS = 5000
  private last: { text: string; at: number } | null = null
  private before: string | null = null
  private begun = false

  took(text: string, now = Date.now()): void {
    this.last = { text, at: now }
  }

  /** The user speaks: only a turn's first words say what it follows. */
  heard(now = Date.now()): void {
    if (this.begun) return
    this.begun = true
    this.before = this.last && now - this.last.at <= HandedOverWords.WINDOW_MS ? this.last.text : null
    this.last = null
  }

  /** Their turn is over: the words it finishes, or null for a turn of its own. */
  finish(now = Date.now()): string | null {
    this.heard(now)
    const before = this.before
    this.before = null
    this.begun = false
    return before
  }
}

/**
 * They asked for something and then said goodbye, in two drops of the connection: the call ends once the model is
 * done with the request. Its first finished turn may only be "Sure.", said before it hands the request over, so the
 * call waits for quiet, and for the answer to what was handed over, but never long: Hermes' later answer is in the chat.
 */
export class LeaveTaking {
  static readonly QUIET_MS = 3000
  static readonly ANSWER_MS = 15_000
  private timer = 0
  private leaving = false
  // The handoffs whose answer is still to come: one answered, or cancelled, says nothing of the others.
  private owed = new Set<string>()

  private paused = false

  /**
   * `held`: their request is still being put right (the model spoke of work it never handed over), which gets a while
   * longer.
   */
  constructor(private readonly end: () => void, private readonly held: () => boolean = () => false) {}

  start(): void {
    this.leaving = true
    this.paused = false
    this.owed.clear()
    this.wait(LeaveTaking.ANSWER_MS)
  }

  /** They said something else, or the call is ending already. */
  cancel(): void {
    this.leaving = this.paused = false
    this.owed.clear()
    window.clearTimeout(this.timer)
  }

  /** The connection dropped again: they may say something else meanwhile. */
  pause(): void {
    this.paused = this.leaving
    window.clearTimeout(this.timer)
  }

  /** It's back, and they said nothing: the goodbye stands. */
  resume(): void {
    if (!this.paused) return
    this.paused = false
    this.wait(LeaveTaking.ANSWER_MS)
  }

  modelSpeaks(): void {
    this.wait(LeaveTaking.ANSWER_MS)
  }

  /** The model handed work over: what it says before the answer doesn't end the call. */
  handedOver(id: string): void {
    this.owed.add(id)
    this.wait(LeaveTaking.ANSWER_MS)
  }

  /** The model was given that one's answer. */
  told(id: string): void {
    this.owed.delete(id)
    this.wait(LeaveTaking.ANSWER_MS)
  }

  modelFinished(): void {
    this.wait(this.owed.size ? LeaveTaking.ANSWER_MS : LeaveTaking.QUIET_MS)
  }

  private wait(ms: number): void {
    if (!this.leaving || this.paused) return
    window.clearTimeout(this.timer)
    const latest = Date.now() + ms + LeaveTaking.ANSWER_MS
    const due = () => {
      if (this.held() && Date.now() < latest) {
        this.timer = window.setTimeout(due, 200)
        return
      }
      this.leaving = false
      this.end()
    }
    this.timer = window.setTimeout(due, ms)
  }
}

/**
 * What the user said last on a call whose transcript comes in pieces, for a goodbye the model doesn't act on.
 * A pause isn't an end ("Hang up… the coat"): the words count once the model answered them, or once they read as
 * finished and it's quiet.
 */
export class LastUtterance {
  private text = ''
  private replied = false
  private cut = false

  /** `whole`: each transcript is a whole utterance, written with or without its period (Qwen), not a piece (Gemini). */
  constructor(private readonly whole = false) {}

  heard(piece: string): void {
    if (this.replied || this.whole) this.text = ''
    if (this.whole) this.cut = false
    this.replied = false
    this.text += piece
  }

  /** The model's words: what the user says after them is another utterance. */
  spoke(): void {
    this.replied = true
    this.cut = false
  }

  /** The user talked over the model: its turn ending answers nothing they say now. */
  interrupted(): void {
    this.cut = true
  }

  /** The model's turn ended: whether it answered words that end the call. */
  answered(): boolean {
    const cut = this.cut
    this.cut = false
    if (cut) return false
    this.replied = true
    return asksToEndCall(this.text)
  }

  /** Whether the words end the call as they stand. */
  get ends(): boolean {
    return (this.whole || /[.!?。！？]\s*$/.test(this.text)) && asksToEndCall(this.text)
  }
}
