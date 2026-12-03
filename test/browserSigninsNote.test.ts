import { describe, expect, it } from 'vitest'
import { noSigninSourceNote, signinsCopiedNote } from '../src/renderer/src/state/browserSignins'

describe('what copying said, in the Settings row (desktop#1143)', () => {
  it('says each outcome in words', () => {
    expect(signinsCopiedNote({ ok: true, copied: 12, skipped: 0 }, 'Google Chrome', 'Furina')).toBe('Copied your sign-ins from Google Chrome. Reload a page in Furina’s browser to see it signed in.')
    expect(signinsCopiedNote({ ok: true, copied: 0, skipped: 0 }, 'Brave', 'Furina')).toBe('Brave isn’t signed in to any site on this computer.')
    expect(signinsCopiedNote({ ok: true, copied: 0, skipped: 7 }, 'Brave', 'Furina')).toBe('Brave’s sign-ins were found, but Furina’s browser didn’t take them. Try again in a moment.')
    expect(signinsCopiedNote({ ok: false, failure: 'in-use' }, 'Microsoft Edge', 'Furina')).toBe('Microsoft Edge is holding its sign-ins right now. Quit Microsoft Edge, then copy again.')
    expect(signinsCopiedNote({ ok: false, failure: 'locked' }, 'Google Chrome', 'Furina')).toBe('Google Chrome won’t share its sign-ins with other apps on this computer. Sign in to the site in Furina’s browser instead.')
    expect(signinsCopiedNote({ ok: false, failure: 'failed' }, 'Brave', 'Furina')).toBe('Brave’s sign-ins couldn’t be copied. Try again in a moment.')
    // A browser that never started has nothing to answer: "couldn't be copied" fits it better than "didn't answer" (desktop#1162).
    expect(signinsCopiedNote({ ok: false, failure: 'no-start' }, 'Brave', 'Furina')).toBe('Brave’s sign-ins couldn’t be copied. Try again in a moment.')
    expect(signinsCopiedNote({ ok: false, failure: 'timeout' }, 'Chromium', 'Furina')).toBe('Chromium didn’t answer. Try again in a moment.')
  })

  it('names the browsers that lock their sign-ins when none here can share them (Chrome and Edge on Windows)', () => {
    expect(noSigninSourceNote([], 'Furina')).toBe('Firefox, Chrome, Edge, Brave or Chromium on this computer can share its sign-ins here. None was found.')
    expect(noSigninSourceNote([{ id: 'edge', name: 'Microsoft Edge', locked: true }], 'Furina')).toBe('Microsoft Edge won’t share its sign-ins with other apps on this computer. Sign in to sites in Furina’s browser instead.')
    expect(noSigninSourceNote([{ id: 'chrome', name: 'Google Chrome', locked: true }, { id: 'edge', name: 'Microsoft Edge', locked: true }], 'Furina')).toBe('Google Chrome and Microsoft Edge won’t share their sign-ins with other apps on this computer. Sign in to sites in Furina’s browser instead.')
  })
})
