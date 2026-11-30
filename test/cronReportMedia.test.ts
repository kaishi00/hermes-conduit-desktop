import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('opens a cron report through the reply renderer and folds its files by name', () => {
  const source = readFileSync(new URL('../src/renderer/src/components/Transcript.tsx', import.meta.url), 'utf8')
  const card = source.match(/function CronReportCard[\s\S]*?\n}/)?.[0] ?? ''
  expect(card).toContain('<Reply text={shown} />')
  expect(card).toContain('namingFiles(shown)')
  expect(card).toContain('cronReportMediaTags(report)')
})
