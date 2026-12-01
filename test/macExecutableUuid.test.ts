import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import afterPack, { readUuids, setUuids, sliceUuid } from '../scripts/mac-executable-uuid.mjs'

const ARM64 = 0x0100000c
const X86_64 = 0x01000007
// Electron 44's stock launcher UUIDs (dwarfdump --uuid), which every app on that Electron shares (issue 902).
const STOCK: Record<number, string> = { [ARM64]: '4C4C448B-5555-3144-A137-BC5609565491', [X86_64]: '4C4C44C5-5555-3144-A1C7-2B66176047F4' }

/** A thin 64-bit Mach-O: header, a segment command, then LC_UUID with the stock UUID. */
function thin(cpuType: number, withUuid = true): Buffer {
  const commands = withUuid ? 2 : 1
  const b = Buffer.alloc(32 + 72 + (withUuid ? 24 : 0) + 64)
  b.writeUInt32LE(0xfeedfacf, 0)
  b.writeUInt32LE(cpuType, 4)
  b.writeUInt32LE(2, 12) // MH_EXECUTE
  b.writeUInt32LE(commands, 16)
  b.writeUInt32LE(72 + (withUuid ? 24 : 0), 20)
  b.writeUInt32LE(0x19, 32) // LC_SEGMENT_64
  b.writeUInt32LE(72, 36)
  if (withUuid) {
    b.writeUInt32LE(0x1b, 104)
    b.writeUInt32LE(24, 108)
    Buffer.from(STOCK[cpuType]!.replace(/-/g, ''), 'hex').copy(b, 112)
  }
  b.fill(0xab, b.length - 64)
  return b
}

/** A universal file as lipo writes it: the fat header, then each slice at its offset. */
function universal(parts: Buffer[]): Buffer {
  const offsets = parts.map((_, i) => 4096 * (i + 1))
  const out = Buffer.alloc(offsets.at(-1)! + parts.at(-1)!.length)
  out.writeUInt32BE(0xcafebabe, 0)
  out.writeUInt32BE(parts.length, 4)
  parts.forEach((p, i) => {
    const e = 8 + i * 20
    out.writeUInt32BE(p.readUInt32LE(4), e)
    out.writeUInt32BE(offsets[i]!, e + 8)
    out.writeUInt32BE(p.length, e + 12)
    out.writeUInt32BE(12, e + 16)
    p.copy(out, offsets[i]!)
  })
  return out
}

const changed = (a: Buffer, b: Buffer) => [...a].filter((v, i) => v !== b[i]).length

describe("the Mac launcher's own UUID (issue 902)", () => {
  it("replaces Electron's stock UUID and nothing else", () => {
    const stock = thin(ARM64)
    expect(readUuids(stock)).toEqual([{ cpuType: ARM64, uuid: STOCK[ARM64] }])
    const patched = setUuids(Buffer.from(stock), 'dev.conduit.desktop')
    const [{ uuid }] = readUuids(patched)
    expect(uuid).not.toBe(STOCK[ARM64])
    // RFC 9562 version 8, variant 10.
    expect(uuid).toMatch(/^[0-9A-F]{8}-[0-9A-F]{4}-8[0-9A-F]{3}-[89AB][0-9A-F]{3}-[0-9A-F]{12}$/)
    expect(changed(stock, patched)).toBeLessThanOrEqual(16)
  })

  it('stays the same across builds, so the Local Network answer survives an update', () => {
    const once = setUuids(thin(ARM64), 'dev.conduit.desktop')
    expect(setUuids(Buffer.from(once), 'dev.conduit.desktop').equals(once)).toBe(true)
    expect(setUuids(thin(ARM64), 'dev.conduit.desktop').equals(once)).toBe(true)
    // Pinned: changing these resets every user's Local Network answer. CI's
    // Mac package job checks the packed app against the same values.
    expect(readUuids(once)[0]!.uuid).toBe('538ADE0A-0571-8724-A51A-1076939BC59F')
    expect(readUuids(setUuids(thin(X86_64), 'dev.conduit.desktop'))[0]!.uuid).toBe('FE8BB920-E44C-81DC-8FA4-C0C681FA9506')
  })

  it('differs for another app and for each CPU type', () => {
    expect(sliceUuid('dev.conduit.desktop', ARM64).equals(sliceUuid('com.example.other', ARM64))).toBe(false)
    expect(sliceUuid('dev.conduit.desktop', ARM64).equals(sliceUuid('dev.conduit.desktop', X86_64))).toBe(false)
  })

  it("gives each slice of the universal build its own, the same as each arch's pass before the merge", () => {
    const stock = universal([thin(X86_64), thin(ARM64)])
    const patched = setUuids(Buffer.from(stock), 'dev.conduit.desktop')
    const uuids = readUuids(patched)
    expect(uuids.map(u => u.cpuType)).toEqual([X86_64, ARM64])
    expect(uuids.map(u => u.uuid)).not.toContain(STOCK[ARM64])
    expect(uuids.map(u => u.uuid)).not.toContain(STOCK[X86_64])
    expect(changed(stock, patched)).toBeLessThanOrEqual(32)
    const mergedAfterPasses = universal([setUuids(thin(X86_64), 'dev.conduit.desktop'), setUuids(thin(ARM64), 'dev.conduit.desktop')])
    expect(mergedAfterPasses.equals(patched)).toBe(true)
  })

  it('refuses a file it cannot patch rather than ship the stock UUID', () => {
    expect(() => setUuids(Buffer.from('#!/bin/sh\necho hi\n'.padEnd(64)), 'dev.conduit.desktop')).toThrow('not a 64-bit Mach-O')
    expect(() => setUuids(thin(ARM64, false), 'dev.conduit.desktop')).toThrow('no LC_UUID')
  })
})

describe('the afterPack hook', () => {
  let dir = ''
  afterEach(() => dir && rmSync(dir, { recursive: true, force: true }))

  const packed = () => {
    dir = mkdtempSync(join(tmpdir(), 'conduit-afterpack-'))
    const macos = join(dir, 'Conduit.app', 'Contents', 'MacOS')
    mkdirSync(macos, { recursive: true })
    writeFileSync(join(macos, 'Conduit'), universal([thin(X86_64), thin(ARM64)]))
    return join(macos, 'Conduit')
  }
  const context = (electronPlatformName: string) => ({
    electronPlatformName,
    appOutDir: dir,
    packager: { appInfo: { productFilename: 'Conduit', id: 'dev.conduit.desktop' } }
  })

  it.skipIf(process.platform === 'darwin')('patches the Mac app it packed', async () => {
    const executable = packed()
    await afterPack(context('darwin'))
    expect(readUuids(readFileSync(executable)).map(u => u.uuid)).toEqual([
      readUuids(setUuids(thin(X86_64), 'dev.conduit.desktop'))[0]!.uuid,
      readUuids(setUuids(thin(ARM64), 'dev.conduit.desktop'))[0]!.uuid
    ])
  })

  it('leaves Windows and Linux packages alone', async () => {
    const executable = packed()
    const before = readFileSync(executable)
    await afterPack(context('win32'))
    await afterPack(context('linux'))
    expect(readFileSync(executable).equals(before)).toBe(true)
  })

  it('fails the build when the launcher is missing', async () => {
    packed()
    await expect(afterPack({ ...context('darwin'), packager: { appInfo: { productFilename: 'Other', id: 'x' } } })).rejects.toThrow("Couldn't give")
  })
})
