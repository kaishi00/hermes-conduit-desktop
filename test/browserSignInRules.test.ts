import { describe, expect, it } from 'vitest'
import { CHECK_WAIT_MAX_MS, checkWait, cookieJarOf, firefoxHeaders, GoogleSignInPages, googleSignInUserAgent, isGoogleSignIn, isWebPage, lookRequest, nameAfterLoad, type NamedPage, pastSignIn, plainUserAgent, RELOAD_AGAIN_AFTER_MS, signInPartition } from '../src/main/browserSignInRules'

describe('a page load during an in-flight sign-in check (issue 520)', () => {
  it('remembers the load and runs it once the check ends', () => {
    expect(lookRequest(true, true, false)).toEqual({ run: false, pending: true })
    expect(lookRequest(false, false, true)).toEqual({ run: true, pending: false })
    // A timer look while checking is not remembered as a load.
    expect(lookRequest(true, false, false)).toEqual({ run: false, pending: false })
    // A second load before the check ends stays pending once.
    expect(lookRequest(true, true, true)).toEqual({ run: false, pending: true })
  })

  it('does not keep the load the check started on to check it twice (desktop#520)', () => {
    // did-finish-load for the load whose did-navigate began the check.
    expect(lookRequest(true, true, false, true)).toEqual({ run: false, pending: false })
    // A load that came after the check began is kept.
    expect(lookRequest(true, true, false, false)).toEqual({ run: false, pending: true })
    // Out of a check, a load always runs.
    expect(lookRequest(false, true, false, true)).toEqual({ run: true, pending: false })
  })
})

describe('the sign-in window’s rules', () => {
  it('keeps one browser session per dashboard address, apart from every other', () => {
    const one = signInPartition('https://hermes.example.com/hermes')
    expect(one).toMatch(/^persist:signin-[0-9a-f]{24}$/)
    expect(signInPartition('https://hermes.example.com')).toBe(one)
    expect(signInPartition('https://hermes.example.com:8443')).not.toBe(one)
    expect(signInPartition('http://hermes.example.com')).not.toBe(one)
    expect(signInPartition('https://other.example.com')).not.toBe(one)
  })

  it('names the browser without Electron or the app', () => {
    const agent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) conduit-desktop/1.0.2 Chrome/146.0.0.0 Electron/44.1.0 Safari/537.36'
    expect(plainUserAgent(agent, 'conduit-desktop')).toBe('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36')
    expect(plainUserAgent(agent.replace('conduit-desktop', 'Conduit'), 'Conduit')).not.toMatch(/Conduit|Electron/)
  })

  it('reads the cookies the dashboard would be sent, the longer path first for a name set twice', () => {
    expect(cookieJarOf([
      { name: '_oauth2_proxy', value: 'a', path: '/' },
      { name: 'hermes_session', value: 'root', path: '/' },
      { name: 'hermes_session', value: 'prefixed', path: '/hermes' },
      { name: '', value: 'x' }
    ])).toEqual({ _oauth2_proxy: 'a', hermes_session: 'prefixed' })
  })

  it('tries the cookies only on the dashboard itself, past every sign-in page', () => {
    const dashboard = 'https://hermes.example.com'
    expect(pastSignIn('https://hermes.example.com/', dashboard)).toBe(true)
    expect(pastSignIn('https://hermes.example.com/chats', dashboard)).toBe(true)
    expect(pastSignIn('https://accounts.google.com/signin', dashboard)).toBe(false)
    expect(pastSignIn('https://hermes.example.com/oauth2/sign_in', dashboard)).toBe(false)
    expect(pastSignIn('https://hermes.example.com/login?next=%2F', dashboard)).toBe(false)
    expect(pastSignIn('about:blank', dashboard)).toBe(false)
    expect(pastSignIn('', dashboard)).toBe(false)
  })

  it('shows web pages only', () => {
    expect(isWebPage('https://accounts.google.com/')).toBe(true)
    expect(isWebPage('http://192.168.1.20:9119/')).toBe(true)
    for (const url of ['file:///etc/passwd', 'javascript:alert(1)', 'conduit://pair', 'not a url']) expect(isWebPage(url), url).toBe(false)
  })
})

describe('a dashboard that keeps failing the sign-in window’s check (desktop#511)', () => {
  it('is asked at the usual pace a few times, then less and less often, up to half a minute', () => {
    expect([1, 2].map(failures => checkWait(failures, 1_500))).toEqual([0, 0])
    expect([3, 4, 5].map(failures => checkWait(failures, 1_500))).toEqual([3_000, 6_000, 12_000])
    expect(checkWait(40, 1_500)).toBe(CHECK_WAIT_MAX_MS)
  })
})

describe('Google’s sign-in page', () => {
  const chrome = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.7977.169 Safari/537.36'

  it('is Google’s own accounts page over HTTPS, nothing else', () => {
    expect(isGoogleSignIn('https://accounts.google.com/v3/signin/identifier?flowName=GlifWebSignIn')).toBe(true)
    expect(isGoogleSignIn('http://accounts.google.com/')).toBe(false)
    expect(isGoogleSignIn('https://accounts.google.com.evil.example/')).toBe(false)
    expect(isGoogleSignIn('https://mail.google.com/')).toBe(false)
    expect(isGoogleSignIn('not an address')).toBe(false)
  })

  it('is sent desktop Firefox’s name on this computer’s system, as new as this Chromium', () => {
    expect(googleSignInUserAgent(chrome, 'win32')).toBe('Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:154.0) Gecko/20100101 Firefox/154.0')
    expect(googleSignInUserAgent(chrome, 'darwin')).toBe('Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:154.0) Gecko/20100101 Firefox/154.0')
    expect(googleSignInUserAgent(chrome, 'linux')).toBe('Mozilla/5.0 (X11; Linux x86_64; rv:154.0) Gecko/20100101 Firefox/154.0')
    expect(googleSignInUserAgent('Mozilla/5.0', 'linux')).toMatch(/Firefox\/150\.0$/)
  })

  it('goes as Firefox for every request a page on Google’s sign-in makes, its scripts on other hosts too', () => {
    const headers = { 'User-Agent': chrome, 'sec-ch-ua': '"Chromium";v="152"', 'Sec-CH-UA-Platform': '"Windows"', 'sec-ch-ua-mobile': '?0', Accept: 'text/html' }
    const firefox = googleSignInUserAgent(chrome, 'win32')
    expect(firefoxHeaders(headers, firefox)).toEqual({ Accept: 'text/html', 'User-Agent': firefox })
    const pages = new GoogleSignInPages()
    const script = 'https://www.gstatic.com/_/mss/boq-identity/_/js/k=boq-identity.AccountsSignInUi.en_US'
    // A request to the sign-in itself, from any page; another host only from a page on the sign-in.
    expect(pages.sendsAsFirefox(7, 'https://accounts.google.com/v3/signin/identifier')).toBe(true)
    expect(pages.sendsAsFirefox(7, script)).toBe(false)
    // A redirect from a site's Sign in button lands on Google's sign-in: the page goes as Firefox.
    expect(pages.went(7, 'https://accounts.google.com/o/oauth2/v2/auth?client_id=x')).toBe(true)
    expect(pages.sendsAsFirefox(7, script)).toBe(true)
    expect(pages.sendsAsFirefox(8, script)).toBe(false)
    expect(pages.sendsAsFirefox(undefined, script)).toBe(false)
    // Back to the site, or the tab gone: its name again.
    expect(pages.went(7, 'https://example.com/signed-in')).toBe(false)
    expect(pages.sendsAsFirefox(7, script)).toBe(false)
    pages.went(9, 'https://accounts.google.com/')
    pages.gone(9)
    expect(pages.sendsAsFirefox(9, script)).toBe(false)
  })

})


describe("a redirect never renames the page (Electron's main process died after a passkey sign-in, 2026-12-01)", () => {
  it('keeps setUserAgent out of every did-redirect-navigation handler', async () => {
    const { readFileSync } = await import('node:fs')
    for (const file of ['src/main/sharedBrowser.ts', 'src/main/browserSignIn.ts']) {
      const source = readFileSync(file, 'utf8')
      const handlers = source.split("on('did-redirect-navigation'").slice(1)
      expect(handlers.length, file).toBeGreaterThan(0)
      for (const handler of handlers) {
        const body = handler.slice(0, handler.indexOf('})'))
        expect(body, file).not.toMatch(/setUserAgent|nameFor/)
        expect(body, file).toMatch(/\.went\(/)
      }
    }
  })
})

describe("Google's sign-in page reads Firefox's browser, not Chromium's", () => {
  it('acts on accounts.google.com over https only', async () => {
    const { isGoogleSignInPage } = await import('../src/preload/googleSignInPage')
    expect(isGoogleSignInPage({ protocol: 'https:', hostname: 'accounts.google.com' })).toBe(true)
    expect(isGoogleSignInPage({ protocol: 'http:', hostname: 'accounts.google.com' })).toBe(false)
    expect(isGoogleSignInPage({ protocol: 'https:', hostname: 'mail.google.com' })).toBe(false)
  })

  it('hides userAgentData and the passkey autofill offer', async () => {
    const { asFirefox } = await import('../src/preload/googleSignInPage')
    class FakeNavigator {}
    Object.defineProperty(FakeNavigator.prototype, 'userAgentData', { get: () => ({ brands: [{ brand: 'Chromium', version: '152' }] }), configurable: true })
    const fake = new FakeNavigator()
    const credential = { isConditionalMediationAvailable: () => Promise.resolve(true) }
    const g = globalThis as Record<string, unknown>
    const before = { navigator: Object.getOwnPropertyDescriptor(g, 'navigator'), credential: g.PublicKeyCredential }
    Object.defineProperty(g, 'navigator', { value: fake, configurable: true })
    g.PublicKeyCredential = credential
    try {
      asFirefox()
      expect('userAgentData' in fake).toBe(false)
      await expect(credential.isConditionalMediationAvailable()).resolves.toBe(false)
    } finally {
      if (before.navigator) Object.defineProperty(g, 'navigator', before.navigator)
      else delete g.navigator
      g.PublicKeyCredential = before.credential
    }
  })
})

describe('a page on the sign-in, by its last navigation or redirect', () => {
  it('is on it until it goes elsewhere or is gone', () => {
    const pages = new GoogleSignInPages()
    expect(pages.onSignIn(4)).toBe(false)
    pages.went(4, 'https://accounts.google.com/v3/signin/identifier')
    expect(pages.onSignIn(4)).toBe(true)
    pages.went(4, 'https://myaccount.google.com/')
    expect(pages.onSignIn(4)).toBe(false)
    pages.went(4, 'https://accounts.google.com/')
    pages.gone(4)
    expect(pages.onSignIn(4)).toBe(false)
  })
})

describe('a page takes its name once it has loaded (nameAfterLoad)', () => {
  const FIREFOX = 'Firefox'
  const PLAIN = 'Chromium'
  function page(reads: string | (() => string), id = 7) {
    const calls = { reloads: 0, names: [] as string[] }
    let agent = PLAIN
    const fake: NamedPage = {
      id,
      isDestroyed: () => false,
      getUserAgent: () => agent,
      setUserAgent: ua => {
        agent = ua
        calls.names.push(ua)
      },
      executeJavaScript: async () => (typeof reads === 'function' ? reads() : reads),
      reload: () => {
        calls.reloads++
      }
    }
    return { fake, calls }
  }

  it("leaves a page loaded straight to the sign-in alone when it already reads Firefox's name", async () => {
    const pages = new GoogleSignInPages()
    pages.went(7, 'https://accounts.google.com/')
    const { fake, calls } = page(FIREFOX)
    await nameAfterLoad(fake, pages, FIREFOX, PLAIN)
    expect(calls.names).toEqual([FIREFOX])
    expect(calls.reloads).toBe(0)
  })

  it('loads a page a redirect brought to the sign-in again, once, and not again for a while', async () => {
    const pages = new GoogleSignInPages()
    pages.went(7, 'https://accounts.google.com/')
    const { fake, calls } = page(PLAIN)
    await nameAfterLoad(fake, pages, FIREFOX, PLAIN, () => 1000)
    expect(calls.reloads).toBe(1)
    await nameAfterLoad(fake, pages, FIREFOX, PLAIN, () => 2000)
    expect(calls.reloads).toBe(1)
    await nameAfterLoad(fake, pages, FIREFOX, PLAIN, () => 1000 + RELOAD_AGAIN_AFTER_MS)
    expect(calls.reloads).toBe(2)
  })

  it('gives a page that left the sign-in its plain name back without loading it again', async () => {
    const pages = new GoogleSignInPages()
    pages.went(7, 'https://accounts.google.com/')
    const { fake, calls } = page(FIREFOX)
    await nameAfterLoad(fake, pages, FIREFOX, PLAIN)
    pages.went(7, 'https://myaccount.google.com/')
    await nameAfterLoad(fake, pages, FIREFOX, PLAIN)
    expect(calls.names).toEqual([FIREFOX, PLAIN])
    expect(calls.reloads).toBe(0)
  })

  it("doesn't reload a page that went elsewhere while its name was being read", async () => {
    const pages = new GoogleSignInPages()
    pages.went(7, 'https://accounts.google.com/')
    const { fake, calls } = page(() => {
      pages.went(7, 'https://example.com/')
      return PLAIN
    })
    await nameAfterLoad(fake, pages, FIREFOX, PLAIN)
    expect(calls.reloads).toBe(0)
  })
})

describe('the page and its requests go by one rule for the sign-in', () => {
  it('shares the host between the preload and the main process', async () => {
    const { GOOGLE_SIGN_IN_HOST } = await import('../src/preload/googleSignInPage')
    expect(GOOGLE_SIGN_IN_HOST).toBe('accounts.google.com')
    expect(isGoogleSignIn(`https://${GOOGLE_SIGN_IN_HOST}/v3/signin/identifier`)).toBe(true)
  })

  it('never loads a URL over a navigation to take the name (a post would lose its body)', async () => {
    const { readFileSync } = await import('node:fs')
    for (const file of ['src/main/sharedBrowser.ts', 'src/main/browserSignIn.ts']) {
      expect(readFileSync(file, 'utf8'), file).not.toMatch(/loadURL\(url, \{ userAgent/)
    }
  })
})

describe('a page that leaves the sign-in and comes back', () => {
  it('gets its one reload for the name again', () => {
    const pages = new GoogleSignInPages()
    pages.went(3, 'https://accounts.google.com/')
    expect(pages.mayReload(3, 1000)).toBe(true)
    expect(pages.mayReload(3, 2000)).toBe(false)
    pages.went(3, 'https://example.com/')
    pages.went(3, 'https://accounts.google.com/')
    expect(pages.mayReload(3, 2500)).toBe(true)
  })
})
