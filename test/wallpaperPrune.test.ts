import { mkdtempSync, readdirSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

const userData = mkdtempSync(join(tmpdir(), 'conduit-prune-'))
vi.mock('electron', () => ({ app: { getPath: () => userData }, dialog: {}, nativeImage: {} }))

const { pruneWallpapers, wallpaperFolder } = await import('../src/main/wallpaper')

describe('sweeping bot copies (desktop#1265)', () => {
  it('deletes old bot copies nothing names, and leaves named, fresh and Everywhere copies', async () => {
    const { mkdirSync } = await import('node:fs')
    mkdirSync(wallpaperFolder(), { recursive: true })
    const old = new Date(Date.now() - 5 * 60_000)
    for (const name of ['wallpaper.png', 'bot-1.png', 'bot-2.png', 'bot-3.png', 'notes.txt']) {
      const path = join(wallpaperFolder(), name)
      writeFileSync(path, 'x')
      if (name !== 'bot-3.png') utimesSync(path, old, old)
    }
    await pruneWallpapers([1])
    expect(readdirSync(wallpaperFolder()).sort()).toEqual(['bot-1.png', 'bot-3.png', 'notes.txt', 'wallpaper.png'])
    await pruneWallpapers('not a list')
    expect(readdirSync(wallpaperFolder())).toContain('bot-1.png')
  })
})
