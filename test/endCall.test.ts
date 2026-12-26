import { afterEach, describe, expect, it } from 'vitest'
import { LANGUAGES, setLanguage } from '../src/shared/i18n'
import { LastUtterance, asksToEndCall } from '../src/renderer/src/state/endCall'

// The phone's lists: ConduitTests/VoiceSpokenControlTests.swift (matchesSpokenCommand, asksToEndCall).

afterEach(() => setLanguage('en'))

describe('asksToEndCall', () => {
  it.each([
    'Goodbye.', ' Good bye.', 'Good-bye!', 'Okay, goodbye.', 'Alright, bye bye!', 'Bye, thanks!', 'Thank you, goodbye.', 'Bye for now.', 'That\u2019s all, thanks.',
    'Bye Goodbye', 'Bye. Goodbye.', 'Okay, bye, goodbye, thanks!', "That's all, bye.", 'End the call.', 'Hang up please.', 'Okay, you can hang up.', 'Cool. Okay, goodbye.',
    'HANG UP!', 'end call', 'Please end this call now.', 'Close the call.', 'End the conversation'
  ])('takes "%s"', words => expect(asksToEndCall(words)).toBe(true))

  it.each([
    'goodbye to the old server', 'say goodbye to Sam', 'Thanks.', 'Okay.', 'bye the way, one more thing', '', '...', 'bye bye bye bye',
    'Bye, I mean, goodbye to the old server', 'Hang up the laundry reminder', 'End the call with Alex at five', 'Tell Sam goodbye',
    "Don't hang up.", 'Do not end the call', "Please don't hang up", 'Never hang up', 'He said hang up', 'She said "end the call"', '"Hang up."', '\u201cHang up.\u201d',
    "'Hang up.'", '«Hang up»', 'Hang up and call me back', 'What does hang up mean?', 'Is that all?'
  ])('leaves "%s"', words => expect(asksToEndCall(words)).toBe(false))

  it("takes the app language's own goodbyes, and English in each", () => {
    const own: Record<string, string> = {
      en: 'Bye.', de: 'Tschüss!', es: 'Adiós.', fr: "C'est tout, thanks.", id: 'Sampai jumpa.', it: 'Ciao ciao!', ja: 'さようなら。', ko: '안녕히 계세요.',
      pl: 'Do widzenia.', 'pt-BR': 'Tchau!', ru: 'До свидания.', tr: 'Görüşürüz.', 'zh-Hans': '好的，再见。', 'zh-Hant': '再見！'
    }
    for (const each of LANGUAGES) {
      setLanguage(each)
      expect(asksToEndCall(own[each]!), each).toBe(true)
      expect(asksToEndCall('Hang up.'), each).toBe(true)
    }
    setLanguage('en')
    expect(asksToEndCall('Tschüss!')).toBe(false)
  })
})

describe('LastUtterance', () => {
  it('counts words the model answered, period or not', () => {
    const last = new LastUtterance()
    last.heard('Hang')
    last.heard(' up')
    expect(last.ends).toBe(false)
    last.spoke()
    expect(last.answered()).toBe(true)
  })

  it('never joins two utterances, nor counts one the user cut in with', () => {
    const last = new LastUtterance()
    last.heard('How tall is it?')
    last.spoke()
    last.heard('Hang up')
    last.interrupted()
    expect(last.answered()).toBe(false)
    last.heard('.')
    expect(last.ends).toBe(true)
  })

  it('takes each whole transcript on its own', () => {
    const last = new LastUtterance(true)
    last.interrupted()
    last.heard('How tall is it?')
    last.interrupted()
    last.heard('Hang up')
    expect(last.ends).toBe(true)
    expect(last.answered()).toBe(true)
  })
})
