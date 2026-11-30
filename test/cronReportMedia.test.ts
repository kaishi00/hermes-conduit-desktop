import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { cronReportMediaTags, cronReportPreview } from '../src/renderer/src/state/media'

it('opens a cron report through the reply renderer and folds its files by name', () => {
  const source = readFileSync(new URL('../src/renderer/src/components/Transcript.tsx', import.meta.url), 'utf8')
  const card = source.match(/function CronReportCard[\s\S]*?\n}/)?.[0] ?? ''
  expect(card).toContain('<Reply text={shown} />')
  expect(card).toContain('cronReportPreview(report)')
  expect(card).toContain('cronReportMediaTags(report)')
})

it('turns reference lines into media tags, with or without a list marker', () => {
  expect(cronReportMediaTags('@image:/tmp/a.png')).toBe('MEDIA:/tmp/a.png')
  expect(cronReportMediaTags('- @file:"/tmp/a b.pdf"')).toBe('MEDIA:/tmp/a b.pdf')
  expect(cronReportMediaTags('  2. @image:`/tmp/c.png`')).toBe('  MEDIA:/tmp/c.png')
})

it('leaves references inside fences and math blocks as written', () => {
  const report = ['```', '@image:/tmp/a.png', '```', '$$', '@file:/tmp/b.pdf', '$$', '\\[', '@image:/tmp/c.png', '\\]'].join('\n')
  expect(cronReportMediaTags(report)).toBe(report)
  expect(cronReportPreview(report)).toBe(report)
})

it('does not draw run-together, backticked, re-quoted or quote-only values', () => {
  for (const line of ['@image:/a.png@file:/b.pdf', '@image:a`b.png', '@image:"a" "b"', '@image:""', "@file:''"]) {
    expect(cronReportMediaTags(line)).toBe(line)
    expect(cronReportPreview(line)).toBe(line)
  }
})

it('folds a reference line, and only the file name of an older media line', () => {
  expect(cronReportPreview('- @image:/tmp/a.png')).toBe('a.png')
  expect(cronReportPreview('Before\nMEDIA:/tmp/b.pdf\nAfter')).toBe('Before\nb.pdf\nAfter')
  expect(cronReportPreview('Only text\n@image:/tmp/c.png')).toBe('Only text\nc.png')
})
