/**
 * Gives the Mac app's main executable a Mach-O LC_UUID of its own (issue 902).
 *
 * macOS Local Network privacy tracks a program by its main executable's
 * LC_UUID (Apple's Local Network Privacy FAQ-17, TN3179). Electron ships one
 * prebuilt launcher, so every app on the same Electron has the same UUID, and
 * macOS answered Conduit's Local Network check with another Electron app's
 * permission: Conduit was blocked and never asked
 * (electron/electron#55101, electron-builder#10297).
 *
 * electron-builder runs this as its afterPack hook, before it signs, so the
 * signature covers the new value. The UUID comes from the appId and each
 * slice's CPU type: it stays the same across releases, so the user's answer
 * survives updates, and each slice of the universal build keeps its own. A
 * universal build calls the hook for each arch and again for the merged app;
 * the same input gives the same UUID, so a second pass changes nothing. Only
 * the small launcher changes: Electron Framework and the helpers keep
 * Electron's binaries and its symbols.
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'

const MH_MAGIC_64 = 0xfeedfacf
const FAT_MAGIC = 0xcafebabe
const FAT_MAGIC_64 = 0xcafebabf
const LC_UUID = 0x1b
const UUID_COMMAND_SIZE = 24
const MACH_HEADER_64_SIZE = 32

/** The UUID for one slice: RFC 9562 version 8 (custom), from the appId and the slice's CPU type. */
export function sliceUuid(appId, cpuType) {
  const bytes = createHash('sha256').update(`conduit-executable-uuid:${appId}:${cpuType}`).digest().subarray(0, 16)
  bytes[6] = (bytes[6] & 0x0f) | 0x80
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  return bytes
}

/** The thin 64-bit slices of a Mach-O file, by offset: one for a thin file, one per arch for a universal one. */
function slices(binary) {
  if (binary.length >= 8 && (binary.readUInt32BE(0) === FAT_MAGIC || binary.readUInt32BE(0) === FAT_MAGIC_64)) {
    const wide = binary.readUInt32BE(0) === FAT_MAGIC_64
    const count = binary.readUInt32BE(4)
    const entry = wide ? 32 : 20
    // No arch at all would leave nothing to give a UUID, and the stock file would ship unpatched.
    if (count === 0) throw new Error('universal header lists no architectures')
    if (8 + count * entry > binary.length) throw new Error('universal header runs past the end of the file')
    return Array.from({ length: count }, (_, i) => {
      const at = 8 + i * entry
      return wide ? Number(binary.readBigUInt64BE(at + 8)) : binary.readUInt32BE(at + 8)
    })
  }
  return [0]
}

/** Where a thin slice's LC_UUID bytes start, and its CPU type. */
function uuidField(binary, start) {
  if (binary.length < start + MACH_HEADER_64_SIZE || binary.readUInt32LE(start) !== MH_MAGIC_64) {
    throw new Error('not a 64-bit Mach-O executable')
  }
  const cpuType = binary.readUInt32LE(start + 4)
  const count = binary.readUInt32LE(start + 16)
  let at = start + MACH_HEADER_64_SIZE
  for (let i = 0; i < count; i++) {
    if (at + 8 > binary.length) break
    const size = binary.readUInt32LE(at + 4)
    // A uuid_command is 24 bytes; a shorter one, or one the file ends inside, has no whole UUID to read or write.
    if (binary.readUInt32LE(at) === LC_UUID) {
      if (size !== UUID_COMMAND_SIZE) throw new Error(`LC_UUID load command is ${size} bytes, not ${UUID_COMMAND_SIZE}`)
      if (at + UUID_COMMAND_SIZE > binary.length) throw new Error('LC_UUID load command is cut off by the end of the file')
      return { offset: at + 8, cpuType }
    }
    if (size < 8) break
    at += size
  }
  throw new Error('no LC_UUID load command')
}

const format = bytes => {
  const hex = bytes.toString('hex').toUpperCase()
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** Each slice's CPU type and LC_UUID, as dwarfdump --uuid prints it. */
export function readUuids(binary) {
  return slices(binary).map(start => {
    const { offset, cpuType } = uuidField(binary, start)
    return { cpuType, uuid: format(binary.subarray(offset, offset + 16)) }
  })
}

/** Writes each slice's own UUID into the binary, in place. */
export function setUuids(binary, appId) {
  for (const start of slices(binary)) {
    const { offset, cpuType } = uuidField(binary, start)
    sliceUuid(appId, cpuType).copy(binary, offset)
  }
  return binary
}

/** electron-builder's afterPack hook (electron-builder.yml). */
export default async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin' && context.electronPlatformName !== 'mas') return
  const { productFilename, id } = context.packager.appInfo
  const executable = join(context.appOutDir, `${productFilename}.app`, 'Contents', 'MacOS', productFilename)
  try {
    writeFileSync(executable, setUuids(readFileSync(executable), id))
  } catch (e) {
    throw new Error(`Couldn't give ${executable} its own UUID: ${e instanceof Error ? e.message : e}`)
  }
  if (process.platform !== 'darwin') return
  try {
    adHocSign(executable, id)
  } catch (e) {
    throw new Error(`Couldn't sign ${executable} ad hoc after giving it its own UUID: ${e instanceof Error ? e.message : e}`)
  }
}

// The new UUID breaks the launcher's ad-hoc signature, and Apple silicon
// won't start an executable with a broken one. Signing it ad hoc again keeps
// a build that skips signing (CI's packages) launchable; electron-builder's
// own signing replaces this one. It's signed as a copy outside the app:
// codesign treats the app's own executable as the whole bundle and refuses
// it while Electron Framework is still unsigned (the x64 pass).
function adHocSign(executable, id) {
  const dir = mkdtempSync(join(tmpdir(), 'conduit-launcher-'))
  try {
    const copy = join(dir, basename(executable))
    copyFileSync(executable, copy)
    execFileSync('codesign', ['--force', '--sign', '-', '--identifier', id, copy], { stdio: 'inherit' })
    copyFileSync(copy, executable)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
