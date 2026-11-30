import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const builder = readFileSync(join(__dirname, '..', 'electron-builder.yml'), 'utf8').replace(/\r\n/g, '\n')

/** The keys under `mac:` → `extendInfo:`, which electron-builder writes into the Mac Info.plist. */
function macInfoKeys(): string[] {
  const mac = builder.match(/^mac:\n((?: .*\n|\n)*)/m)?.[1] ?? ''
  const extendInfo = mac.match(/^ {2}extendInfo:\n((?: {4}.*\n)*)/m)?.[1] ?? ''
  return [...extendInfo.matchAll(/^ {4}(\w+): \S/gm)].map(match => match[1])
}

describe('Mac packaging', () => {
  it('asks for Local Network access, so a dashboard on the LAN can be reached (issue 902)', () => {
    expect(macInfoKeys()).toContain('NSLocalNetworkUsageDescription')
  })

  it('asks for the microphone', () => {
    expect(macInfoKeys()).toContain('NSMicrophoneUsageDescription')
  })
})
