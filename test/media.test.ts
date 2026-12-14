import { describe, expect, it } from 'vitest'
import { cronReportMediaTags, livePageBlockKeys, mediaKind, namingFiles, splitReply } from '../src/renderer/src/state/media'

describe('splitReply', () => {
  it('leaves a reply without tags as one block', () => {
    expect(splitReply('Hello\nthere')).toEqual([{ kind: 'markdown', text: 'Hello\nthere' }])
  })

  it('turns a tag alone on its line into a card, keeping the words around it', () => {
    expect(splitReply('Here is your summary:\nMEDIA:/tmp/hermes/voice 12.ogg\nEnjoy')).toEqual([
      { kind: 'markdown', text: 'Here is your summary:' },
      { kind: 'media', path: '/tmp/hermes/voice 12.ogg' },
      { kind: 'markdown', text: 'Enjoy' }
    ])
  })

  it('takes an unknown extension when the tag has the line to itself', () => {
    expect(splitReply('MEDIA:/srv/out/build.bin')).toEqual([{ kind: 'media', path: '/srv/out/build.bin' }])
  })

  it('finds tags mid-sentence with known extensions', () => {
    expect(splitReply('I saved MEDIA:/tmp/a.png and MEDIA:C:\\out\\b.pdf for you.')).toEqual([
      { kind: 'markdown', text: 'I saved and for you.' },
      { kind: 'media', path: '/tmp/a.png' },
      { kind: 'media', path: 'C:\\out\\b.pdf' }
    ])
  })

  it('reads a Markdown image around a tag, with its label', () => {
    expect(splitReply('![The chart](MEDIA:/tmp/chart.png)')).toEqual([{ kind: 'media', path: '/tmp/chart.png', alt: 'The chart' }])
  })

  it('handles quoted and emphasized tags', () => {
    expect(splitReply('**MEDIA:"/tmp/My File.pdf"**')).toEqual([{ kind: 'media', path: '/tmp/My File.pdf' }])
  })

  it('drops delivery directives', () => {
    expect(splitReply('[[audio_as_voice]]\nMEDIA:/tmp/v.ogg')).toEqual([{ kind: 'media', path: '/tmp/v.ogg' }])
  })

  it('leaves tags in code, fences and quotes as text', () => {
    const text = 'Use `MEDIA:/tmp/a.png` like so\n```\nMEDIA:/tmp/b.png\n```\n> MEDIA:/tmp/c.png'
    expect(splitReply(text)).toEqual([{ kind: 'markdown', text }])
  })

  it('leaves prose with no path alone', () => {
    expect(splitReply('social MEDIA: we are live')).toEqual([{ kind: 'markdown', text: 'social MEDIA: we are live' }])
  })
})

describe('mediaKind', () => {
  it('names images, audio, video and files', () => {
    expect([mediaKind('/a.PNG'), mediaKind('/b.opus'), mediaKind('/c.mov'), mediaKind('/d.zip')]).toEqual(['image', 'audio', 'video', 'file'])
  })
})

describe('pictures on the Hermes host', () => {
  it('are read through the dashboard, in the chat’s profile', async () => {
    const { readDataUrlPath, pictureDataUrl } = await import('../src/renderer/src/state/gatewayPictures')
    expect(readDataUrlPath('/h/images/a b.png')).toBe('/api/fs/read-data-url?path=%2Fh%2Fimages%2Fa%20b.png')
    expect(readDataUrlPath('/h/a.png', 'default')).toBe('/api/fs/read-data-url?path=%2Fh%2Fa.png')
    expect(readDataUrlPath('/h/a.png', 'furina')).toBe('/api/fs/read-data-url?path=%2Fh%2Fa.png&profile=furina')
    expect(pictureDataUrl({ dataUrl: 'data:image/png;base64,AAAA' })).toBe('data:image/png;base64,AAAA')
    expect(pictureDataUrl({ dataUrl: 'data:application/pdf;base64,AAAA' })).toBeNull()
    expect(pictureDataUrl({ dataUrl: 'data:image/png;base64,' + 'A'.repeat(23_000_000) })).toBeNull()
    expect(pictureDataUrl(null)).toBeNull()
  })
})

describe('::preview directives', () => {
  it("draws an HTML file in place and keeps the words around it", () => {
    expect(splitReply('I drew it.\n::preview{file="/tmp/a b/report.html"} Have a look.')).toEqual([
      { kind: 'markdown', text: 'I drew it.' },
      { kind: 'preview', path: '/tmp/a b/report.html' },
      { kind: 'markdown', text: 'Have a look.' }
    ])
  })

  it("gives another file a card, and leaves examples and fileless ones as text", () => {
    expect(splitReply("::preview{file='/tmp/data.csv'}")).toEqual([{ kind: 'media', path: '/tmp/data.csv' }])
    expect(splitReply('Use `::preview{file="/x.html"}` to draw one.')).toEqual([{ kind: 'markdown', text: 'Use `::preview{file="/x.html"}` to draw one.' }])
    expect(splitReply('std::preview{file="/x.html"}')).toEqual([{ kind: 'markdown', text: 'std::preview{file="/x.html"}' }])
    expect(splitReply('::preview{}')).toEqual([{ kind: 'markdown', text: '::preview{}' }])
  })
})

describe('a cron report’s media references (desktop#895)', () => {
  it('turns @image: and @file: lines into MEDIA: tags and names them in the folded preview', () => {
    const report = 'Done.\n@image:/Users/me/charts/example.png\n@file:`/Users/me/out/report.pdf`\nAll good.'
    const shown = cronReportMediaTags(report)
    expect(shown).toContain('MEDIA:/Users/me/charts/example.png')
    expect(shown).toContain('MEDIA:/Users/me/out/report.pdf')
    expect(splitReply(shown).filter(b => b.kind === 'media')).toHaveLength(2)
    const folded = namingFiles(shown)
    expect(folded).not.toContain('/Users/me/')
    expect(folded).toContain('example.png')
    expect(folded).toContain('report.pdf')
  })

  it('leaves words with an inline @image: mention alone', () => {
    expect(cronReportMediaTags('see @image:/tmp/a.png here')).toBe('see @image:/tmp/a.png here')
  })
})

describe('livePageBlockKeys', () => {
  it('keys a Live Page by the page, not its place, so a block above it keeps its card (issue 1814)', () => {
    const page = { kind: 'livePage', id: 'lp-1', version: 2 } as const
    const before = livePageBlockKeys([{ kind: 'markdown' }, page])
    const after = livePageBlockKeys([{ kind: 'markdown' }, { kind: 'preview' }, { kind: 'markdown' }, page])
    expect(before[1]).toBe(after[3])
    expect(before[0]).toBeUndefined()
  })
  it('keeps the same page shown twice apart, and a new version is a new card', () => {
    const keys = livePageBlockKeys([
      { kind: 'livePage', id: 'lp-1', version: null },
      { kind: 'livePage', id: 'lp-1', version: null },
      { kind: 'livePage', id: 'lp-1', version: 3 }
    ])
    expect(new Set(keys).size).toBe(3)
  })
})
