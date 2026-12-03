/**
 * The picture behind the window (Settings > Appearance > Background,
 * desktop#1053). It's picked through the system's file dialog, never a path
 * the page names: the file is checked (kind, size, the dimensions in its header), decoded with nativeImage,
 * and its decoded pixels are written as a PNG into Conduit's own data folder.
 * The page only ever loads that one copy, from conduit-file://background/
 * (viewFiles.ts), so no other path is served and a file that isn't really a
 * picture fails at the decode. The rules are in src/shared/backgroundRules.ts.
 */
import { app, dialog, nativeImage, type BrowserWindow } from 'electron'
import { mkdir, open, rm } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { writeFileAtomic } from './atomicWrite'
import { t } from '../shared/i18n'
import {
  WALLPAPER_EXTENSIONS,
  WALLPAPER_FILE,
  WALLPAPER_HEAD_BYTES,
  WALLPAPER_MAX_BYTES,
  fitWithin,
  pictureAreas,
  wallpaperRefusal,
  type BackgroundPick
} from '../shared/backgroundRules'

export const wallpaperPath = () => join(app.getPath('userData'), 'background', WALLPAPER_FILE)

/** What reading a picked file turns up: its size and first bytes, then its whole contents when it passes the checks. */
async function readPicked(path: string): Promise<{ refusal: Extract<BackgroundPick, { ok: false }>['reason'] } | { bytes: Buffer }> {
  // One handle for the check and the read, so the file can't change in between, and a pipe or a device is turned away before anything waits on it.
  const file = await open(path, 'r')
  try {
    const info = await file.stat()
    if (!info.isFile()) return { refusal: 'type' }
    const head = Buffer.alloc(Math.min(WALLPAPER_HEAD_BYTES, info.size))
    const { bytesRead } = await file.read(head, 0, head.length, 0)
    const refusal = wallpaperRefusal(basename(path), info.size, head.subarray(0, bytesRead))
    if (refusal) return { refusal }
    // Read no further than the cap, even if the file has grown since the stat.
    const bytes = Buffer.alloc(Math.min(info.size, WALLPAPER_MAX_BYTES) + 1)
    const { bytesRead: total } = await file.read(bytes, 0, bytes.length, 0)
    if (total > WALLPAPER_MAX_BYTES) return { refusal: 'size' }
    return { bytes: bytes.subarray(0, total) }
  } finally {
    await file.close()
  }
}

/** Asks for a picture and keeps a decoded copy of it as the background's; says why when it can't. */
export async function chooseWallpaper(owner: BrowserWindow | null): Promise<BackgroundPick> {
  const options: Electron.OpenDialogOptions = {
    properties: ['openFile'],
    filters: [{ name: t('Image'), extensions: [...WALLPAPER_EXTENSIONS] }]
  }
  const picked = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options)
  const path = picked.canceled ? undefined : picked.filePaths[0]
  if (!path) return { ok: false, reason: 'cancelled' }
  try {
    const read = await readPicked(path)
    if ('refusal' in read) return { ok: false, reason: read.refusal }
    // The header's size was checked against the cap above; the decoded size is the same picture's, so it's not checked again.
    const decoded = nativeImage.createFromBuffer(read.bytes)
    const whole = decoded.getSize()
    if (decoded.isEmpty()) return { ok: false, reason: 'decode' }
    const fit = fitWithin(whole.width, whole.height)
    const image = fit.width === whole.width && fit.height === whole.height ? decoded : decoded.resize({ ...fit, quality: 'best' })
    const { width, height } = image.getSize()
    const areas = pictureAreas(image.toBitmap(), width, height)
    const png = image.toPNG()
    await mkdir(dirname(wallpaperPath()), { recursive: true })
    writeFileAtomic(wallpaperPath(), png)
    return { ok: true, name: basename(path), width: whole.width, height: whole.height, ...areas, version: Date.now() }
  } catch (error) {
    console.warn('Conduit: the background picture was not kept', error)
    return { ok: false, reason: 'write' }
  }
}

export async function removeWallpaper(): Promise<void> {
  await rm(wallpaperPath(), { force: true })
}
