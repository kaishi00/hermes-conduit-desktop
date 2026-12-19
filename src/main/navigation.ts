/**
 * The link policy every window shares (main, chat, Quick ask and Bot's
 * Screen windows): links open in a browser, the computer's or Conduit's
 * own beside the chat, never in the window itself, and a page Hermes drew
 * stays in its frame. The rules are in linkPolicy.ts.
 */
import { shell, type WebContents } from 'electron'
import { frameStays, navigatesToBrowser, opensExternally } from './linkPolicy'
import { isCardFrameUrl } from './cardRuntime'
import { isPageUrl } from './pages'
import { viewerFrame } from '../shared/viewFileRules'

const isMac = process.platform === 'darwin'

/**
 * Where a web link clicked in one of the app's pages opens: Conduit's
 * browser when the user chose that (Settings > Browser & this computer) and the page shows a
 * chat whose bot has one, else the computer's. `inConduit` answers whether
 * it took the link.
 */
let inConduit: ((contents: WebContents, url: string) => boolean) | null = null

/** Set once, as the app starts: the shared browser's way in for links. */
export function openLinksInConduit(open: (contents: WebContents, url: string) => boolean): void {
  inConduit = open
}

function openLink(contents: WebContents, url: string): void {
  if (navigatesToBrowser(url) && inConduit?.(contents, url)) return
  void shell.openExternal(url)
}

export function confineNavigation(contents: WebContents): void {
  contents.setWindowOpenHandler(({ url }) => {
    if (opensExternally(url, isMac)) openLink(contents, url)
    return { action: 'deny' }
  })
  // A page Hermes drew stays in its frame, as does a file the viewer shows (and a PDF's viewer) and the card runtime's
  // hidden frame: a link it follows opens in the browser.
  contents.on('will-frame-navigate', event => {
    if (frameStays(event.isMainFrame, isPageUrl(event.url) || viewerFrame(event.url) || isCardFrameUrl(event.url))) return
    event.preventDefault()
    if (navigatesToBrowser(event.url)) openLink(contents, event.url)
  })
  contents.on('will-navigate', (event, url) => {
    if (url !== contents.getURL()) {
      event.preventDefault()
      if (navigatesToBrowser(url)) openLink(contents, url)
    }
  })
}
