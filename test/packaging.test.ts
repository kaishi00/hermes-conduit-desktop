import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const builder = readFileSync(join(__dirname, '..', 'electron-builder.yml'), 'utf8')

describe('Mac packaging', () => {
  it('asks for Local Network access, so a dashboard on the LAN can be reached (issue 902)', () => {
    expect(builder).toMatch(/^ {4}NSLocalNetworkUsageDescription: \S.+$/m)
  })

  it('asks for the microphone', () => {
    expect(builder).toMatch(/^ {4}NSMicrophoneUsageDescription: \S.+$/m)
  })
})
