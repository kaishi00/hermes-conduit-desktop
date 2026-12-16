import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

const temp = mkdtempSync(join(tmpdir(), 'conduit-view-'))
let handler: ((request: Request) => Promise<Response>) | null = null
vi.mock('electron', () => ({
  app: { getPath: () => temp, on: () => undefined },
  protocol: { handle: (_scheme: string, h: (request: Request) => Promise<Response>) => (handler = h) },
  shell: {}
}))

import { viewHostFile, serveViewedFiles } from '../src/main/viewFiles'
import { rangeTotal, streamsType } from '../src/shared/viewFileRules'

const FILM = Buffer.from('0123456789abcdefghij')

/** A host that answers ranges as Hermes' FileResponse does, counting what it sent. */
function rangedHost(ranges = true) {
  const asked: (string | undefined)[] = []
  let sent = 0
  const download = async (_signal: AbortSignal, range?: string) => {
    asked.push(range)
    const m = range && ranges ? /^bytes=(\d+)-(\d+)$/.exec(range) : null
    if (!m) {
      sent += FILM.length
      return new Response(FILM, { status: 200, headers: { 'content-type': 'video/mp4' } })
    }
    const [a, b] = [Number(m[1]), Math.min(Number(m[2]), FILM.length - 1)]
    sent += b - a + 1
    return new Response(FILM.subarray(a, b + 1), { status: 206, headers: { 'content-type': 'video/mp4', 'content-range': `bytes ${a}-${b}/${FILM.length}` } })
  }
  return { download, asked, sent: () => sent }
}

describe('a video the chat’s file card opens plays as it arrives (Eric 2026-12-16)', () => {
  it('reads a ranged answer’s whole size, and only a ranged one', () => {
    expect(rangeTotal(206, 'bytes 0-1/52428800')).toBe(52428800)
    expect(rangeTotal(200, 'bytes 0-1/10')).toBeNull()
    expect(rangeTotal(206, 'bytes 0-1/*')).toBeNull()
    expect(rangeTotal(206, null)).toBeNull()
    expect(streamsType('video/mp4')).toBe(true)
    expect(streamsType('audio/ogg')).toBe(true)
    expect(streamsType('application/pdf')).toBe(false)
  })

  it('asks the host for each stretch the player wants, never copying the file down', async () => {
    serveViewedFiles()
    const host = rangedHost()
    const url = await viewHostFile('/srv/out/clip.mp4', host.download, async () => null)
    expect(url).toMatch(/^conduit-file:\/\//)
    const answer = await handler!(new Request(url!, { headers: { range: 'bytes=10-14' } }))
    expect(answer.status).toBe(206)
    expect(answer.headers.get('content-range')).toBe('bytes 10-14/20')
    expect(answer.headers.get('content-length')).toBe('5')
    expect(Buffer.from(await answer.arrayBuffer()).toString()).toBe('abcde')
    // the probe's two bytes and the stretch: nothing more came down
    expect(host.asked).toEqual(['bytes=0-1', 'bytes=10-14'])
    const whole = await handler!(new Request(url!))
    expect(whole.status).toBe(200)
    expect(Buffer.from(await whole.arrayBuffer()).toString()).toBe(FILM.toString())
  })

  it('copies the file down as before when the host sends it only whole', async () => {
    serveViewedFiles()
    const host = rangedHost(false)
    const url = await viewHostFile('/srv/out/clip.mp4', host.download, async () => null)
    const answer = await handler!(new Request(url!, { headers: { range: 'bytes=10-14' } }))
    expect(answer.status).toBe(206)
    expect(Buffer.from(await answer.arrayBuffer()).toString()).toBe('abcde')
    // the probe found no ranges, then one whole copy
    expect(host.asked).toEqual(['bytes=0-1', undefined])
  })

  it('copies a PDF down without asking for a range', async () => {
    serveViewedFiles()
    const host = rangedHost()
    await viewHostFile('/srv/out/report.pdf', host.download, async () => null)
    expect(host.asked).toEqual([undefined])
  })
})
