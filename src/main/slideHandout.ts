import { WebContentsView, dialog, type BrowserWindow } from 'electron'
import { link, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { dirname, extname, join } from 'node:path'
import { handoutHtml, validHandout, type HandoutResult, type SlideHandout } from '../shared/slideHandout'

// Only our fixed template enters this detached renderer. No page code, frame, preload or app cookies.
export async function renderHandout(snapshot: SlideHandout): Promise<Buffer | null> {
  const view = new WebContentsView({
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, partition: 'slide-handout' }
  })
  const contents = view.webContents
  const timer = setTimeout(() => { if (!view.webContents.isDestroyed()) view.webContents.close() }, 30000)
  try {
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    contents.on('will-navigate', event => event.preventDefault())
    await contents.loadURL('data:text/html;base64,' + Buffer.from(handoutHtml(snapshot)).toString('base64'))
    // Fixed code, never interpolated with slide data. Keep print readable and refuse clipping.
    const fits = await contents.executeJavaScript(`[...document.querySelectorAll('section')].every(page => {
      const article = page.querySelector('article')
      const space = page.clientHeight - 124 - page.querySelector('header').offsetHeight
      for (let size = 26; size >= 16; size -= 2) {
        article.style.fontSize = size + 'px'
        if (article.scrollHeight <= space && article.scrollWidth <= article.clientWidth) return true
      }
      return false
    })`)
    if (!fits) return null
    return await contents.printToPDF({ preferCSSPageSize: true, printBackground: true, generateTaggedPDF: true })
  } finally {
    clearTimeout(timer)
    if (!view.webContents.isDestroyed()) view.webContents.close()
  }
}

/** Publish only a complete new file. An existing name, even one created during print, wins. */
export async function writeHandout(path: string, bytes: Buffer): Promise<void> {
  const dir = await mkdtemp(join(dirname(path), '.conduit-slides-'))
  try {
    const file = join(dir, 'slides.pdf')
    await writeFile(file, bytes, { flag: 'wx', mode: 0o600 })
    await link(file, path)
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}

export async function saveHandout(owner: BrowserWindow, snapshot: unknown): Promise<HandoutResult> {
  if (!validHandout(snapshot)) return 'failed'
  try {
    const picked = await dialog.showSaveDialog(owner, { defaultPath: 'Slides.pdf', filters: [{ name: 'PDF', extensions: ['pdf'] }] })
    if (picked.canceled || !picked.filePath || owner.isDestroyed()) return 'cancelled'
    if (extname(picked.filePath).toLowerCase() !== '.pdf') return 'failed'
    const bytes = await renderHandout(snapshot)
    if (!bytes) return 'too-large'
    if (owner.isDestroyed()) return 'cancelled'
    await writeHandout(picked.filePath, bytes)
    return 'saved'
  } catch (error) {
    return (error as NodeJS.ErrnoException)?.code === 'EEXIST' ? 'exists' : 'failed'
  }
}
