/**
 * Host files a chat's file card opens in Conduit's viewer (desktop#554), as
 * the phone's card opens them in its viewers: a picture, a sound, a video or
 * a PDF is copied down to a folder of Conduit's own in the system's temporary
 * folder and served from the file scheme, which answers byte ranges so a
 * player can seek. The last six copies are kept and the rest removed; the
 * folder is emptied as Conduit starts and as it quits. A page opened in the
 * browser is copied there too. The rules are in
 * src/shared/viewFileRules.ts.
 */
import { app, protocol, shell } from 'electron'
import { createReadStream, rmSync } from 'node:fs'
import { mkdir, rm, stat, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { copyDown, hostFileName, type DataUrl, type Download, type ReadText } from './hostFiles'
import { wallpaperRequestFile } from '../shared/backgroundRules'
import { wallpaperFolder } from './wallpaper'
import { FILE_SCHEME, KEPT_VIEWS, byteRange, isPagePath, pageReadResult, stagedViewName, viewedFileUrl, viewedType } from '../shared/viewFileRules'

interface View {
  file: string
  type: string
}

const views = new Map<string, View>()

const folder = () => join(app.getPath('temp'), 'conduit-view')

/** Removes the copies; one another program holds open (a page the browser still shows) stays, and startup or quit carries on. */
function emptyFolder(): void {
  try {
    rmSync(folder(), { recursive: true, force: true })
  } catch (error) {
    console.warn('Conduit: viewed files left in place', error)
  }
}

/** The scheme's privileges, registered with the page scheme's before the app is ready. */
export const FILE_SCHEME_PRIVILEGES = { scheme: FILE_SCHEME, privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true } }

/** Once the app is ready: empties what an earlier run left and serves the copies. */
export function serveViewedFiles(): void {
  emptyFolder()
  app.on('will-quit', emptyFolder)
  protocol.handle(FILE_SCHEME, async request => {
    const url = new URL(request.url)
    // The background pictures' addresses (wallpaper.ts): the Everywhere copy and bots' own, apart from the temporary copies.
    const wallpaper = wallpaperRequestFile(url)
    const view = wallpaper ? { file: join(wallpaperFolder(), wallpaper), type: 'image/png' } : views.get(url.hostname)
    const size = view ? await stat(view.file).then(s => s.size, () => null) : null
    if (!view || size === null) return new Response('Not found', { status: 404 })
    const headers: Record<string, string> = {
      'Content-Type': view.type,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    }
    const range = byteRange(request.headers.get('range'), size)
    if (range === 'unsatisfiable') return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${size}` } })
    const { start, end } = range ?? { start: 0, end: size - 1 }
    headers['Content-Length'] = String(Math.max(0, end - start + 1))
    if (range) headers['Content-Range'] = `bytes ${start}-${end}/${size}`
    const body = size === 0 ? null : (Readable.toWeb(createReadStream(view.file, { start, end })) as unknown as globalThis.ReadableStream)
    return new Response(body, { status: range ? 206 : 200, headers })
  })
}

/** Copies `path` down for the viewer and gives its address; null when the viewer doesn't show this kind of file from a copy. */
export async function viewHostFile(path: string, download: Download, dataUrl: DataUrl, cancel?: AbortSignal): Promise<string | null> {
  const type = viewedType(path)
  if (!type) return null
  await mkdir(folder(), { recursive: true })
  const id = randomUUID()
  const file = join(folder(), id)
  await copyDown(file, download, dataUrl, cancel)
  return keepView(id, file, type, path)
}

/**
 * Writes a file staged in the composer (its bytes, base64) for the viewer and
 * gives its address, so it's checked before it's sent as a sent file is
 * (desktop#611); null when the viewer doesn't show it from a copy. The copy
 * is one of the six kept, as a file card's.
 */
export async function viewStagedFile(name: string, mime: string, base64: string): Promise<string | null> {
  const viewed = stagedViewName(name, mime)
  const type = viewed ? viewedType(viewed) : null
  if (!viewed || !type) return null
  await mkdir(folder(), { recursive: true })
  const id = randomUUID()
  const file = join(folder(), id)
  await writeFile(file, Buffer.from(base64, 'base64'))
  return keepView(id, file, type, viewed)
}

/** Serves a copy under `id`, removing the oldest past the six kept. */
function keepView(id: string, file: string, type: string, path: string): string {
  views.set(id, { file, type })
  while (views.size > KEPT_VIEWS) {
    const [oldest, view] = views.entries().next().value!
    views.delete(oldest)
    void rm(view.file, { force: true }).catch(() => undefined)
  }
  return viewedFileUrl(id, path)
}

/**
 * A page's text for a tab of Conduit's browser (desktop#882): read as the
 * in-app frame reads it. Null when it isn't a page, or is too long for that
 * read (it opens in the computer's browser instead, from a download).
 */
export async function pageTextForTab(path: string, readText: ReadText): Promise<string | null> {
  if (!isPagePath(path)) return null
  return pageReadResult(await readText())?.text ?? null
}

/**
 * Copies a page (.html, .htm, .xhtml) down and opens it in the default
 * browser, where it runs as any downloaded page does (Eric 2026-11-25,
 * desktop#554). It's read as text, as the in-app frame reads it, so a
 * dashboard answering an unknown route with its own page can't stand in for
 * it; one too long for that read is downloaded. Its copy stays until Conduit
 * quits, since the browser may read it again; false when it isn't a page or
 * the system couldn't open it.
 */
export async function openPageInBrowser(path: string, readText: ReadText, download: Download, dataUrl: DataUrl): Promise<boolean> {
  if (!isPagePath(path)) return false
  const read = pageReadResult(await readText())
  // A dashboard answering an unknown route with its own page is not a file to open.
  if (!read) return false
  const dir = join(folder(), 'pages', randomUUID())
  await mkdir(dir, { recursive: true })
  const file = join(dir, hostFileName(path))
  try {
    if (read.text !== undefined) await writeFile(file, read.text)
    // Read cut short or binary: a page's own download answers as a page, so it's taken as the file.
    else await copyDown(file, download, dataUrl, undefined, true)
  } catch (error) {
    void rm(dir, { recursive: true, force: true }).catch(() => undefined)
    throw error
  }
  return (await shell.openPath(file)) === ''
}
