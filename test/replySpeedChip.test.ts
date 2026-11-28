import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('draws the composer’s reply speed as a chip that does nothing on click', () => {
  const source = readFileSync(new URL('../src/renderer/src/components/Composer.tsx', import.meta.url), 'utf8')
  const chip = source.match(/\{speed \? \([\s\S]*?\) : null\}/)?.[0] ?? ''
  expect(chip).toContain('<span')
  expect(chip).not.toContain('onClick')
  expect(chip).not.toContain('openChatSettings')
})
