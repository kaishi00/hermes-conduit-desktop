// Studio's hardware decode/filter pipeline (CUDA zero-copy & CUDA decode fallback) and shared
// conformed-clip reuse across scenes and exports.
import { execFileSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  GOP,
  assemble,
  conformArgs,
  conformVideo,
  encodeArgs,
  probeFrames,
  probeHardwareEncoder,
  probeHardwarePipeline,
  proxyArgs,
  proxyOf,
  resolveVideoEncoding,
  type Tools
} from '../src/main/studio/media'
import { DATA_DIR, Production, type AgentReach, type SceneRenderer } from '../src/main/studio/production'

const dir = mkdtempSync(join(tmpdir(), 'studio-hw-pipeline-'))
afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))

const has = (cmd: string) => {
  try {
    execFileSync(cmd, ['-version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

/** Executable POSIX wrapper script (matches test/studioVideoEncoding.test.ts on Linux/macOS CI). */
function shWrapper(name: string, body: string): string {
  const f = join(dir, `${name}.sh`)
  writeFileSync(f, `#!/bin/sh\n${body}\n`)
  chmodSync(f, 0o755)
  return f
}

const waitFor = async <T>(read: () => T | undefined, ms = 20_000): Promise<T | undefined> => {
  const until = Date.now() + ms
  for (;;) {
    const v = read()
    if (v) return v
    if (Date.now() > until) return undefined
    await new Promise(r => setTimeout(r, 50))
  }
}

describe('conformArgs and proxyArgs', () => {
  it('places fps before scale/pad on both CPU and GPU conform paths', () => {
    const cpu = conformArgs('in.mp4', 'out.mp4', { w: 960, h: 540 }, 30, 'libx264')
    const cpuVf = cpu[cpu.indexOf('-vf') + 1]
    expect(cpuVf.startsWith('fps=30,scale=960:540:')).toBe(true)
    expect(cpu).not.toContain('-hwaccel')

    const gpu = conformArgs('in.mp4', 'out.mp4', { w: 960, h: 540 }, 30, 'h264_nvenc', 'cuda')
    expect(gpu.slice(0, 4)).toEqual(['-hwaccel', 'cuda', '-hwaccel_output_format', 'cuda'])
    const gpuVf = gpu[gpu.indexOf('-vf') + 1]
    expect(gpuVf).toContain(
      'fps=30,scale_cuda=960:540:force_original_aspect_ratio=decrease:force_divisible_by=2:out_color_matrix=bt709:out_range=tv:format=nv12,pad_cuda=960:540:(ow-iw)/2:(oh-ih)/2,setsar=1'
    )
    // zero-copy hwframes omit -pix_fmt yuv420p while keeping fixed GOP, no B-frames, forced IDR
    expect(gpu).not.toContain('-pix_fmt')
    expect(gpu).toEqual(expect.arrayContaining(['-c:v', 'h264_nvenc', '-g', String(GOP), '-bf', '0', '-no-scenecut', '1', '-forced-idr', '1']))

    const dec = conformArgs('in.mp4', 'out.mp4', { w: 960, h: 540 }, 30, 'h264_nvenc', 'cuda-decode')
    expect(dec.slice(0, 2)).toEqual(['-hwaccel', 'cuda'])
    expect(dec).not.toContain('-hwaccel_output_format')
    expect(dec).toContain('-pix_fmt')
    expect(dec[dec.indexOf('-vf') + 1]).toContain('fps=30,scale=960:540:')

    // libx264 never emits CUDA decode flags even if hw mode is passed
    expect(conformArgs('in.mp4', 'out.mp4', { w: 960, h: 540 }, 30, 'libx264', 'cuda')).not.toContain('-hwaccel')
  })

  it('supports zero-copy CUDA and CUDA-decode modes in proxyArgs for video only', () => {
    const gpu = proxyArgs('video', 'in.mov', 'out.mp4', 'h264_nvenc', { hw: 'cuda' })
    expect(gpu.slice(0, 4)).toEqual(['-hwaccel', 'cuda', '-hwaccel_output_format', 'cuda'])
    expect(gpu[gpu.indexOf('-vf') + 1]).toBe("scale_cuda='min(960,iw)':-2:format=nv12")
    expect(gpu).not.toContain('-pix_fmt')
    expect(gpu).toEqual(expect.arrayContaining(['-c:v', 'h264_nvenc', '-cq', '28', '-b:v', '0']))

    const dec = proxyArgs('video', 'in.mov', 'out.mp4', 'h264_nvenc', { hw: 'cuda-decode' })
    expect(dec.slice(0, 2)).toEqual(['-hwaccel', 'cuda'])
    expect(dec).not.toContain('-hwaccel_output_format')
    expect(dec).toContain('-pix_fmt')

    expect(proxyArgs('image', 'in.png', 'out.jpg', 'h264_nvenc', { hw: 'cuda' })).not.toContain('-hwaccel')
    expect(proxyArgs('audio', 'in.wav', 'out.m4a', 'h264_nvenc', { hw: 'cuda' })).not.toContain('-hwaccel')
    expect(encodeArgs(30, 'h264_nvenc', { hwFrames: true })).not.toContain('-pix_fmt')
    expect(encodeArgs(30, 'h264_nvenc')).toContain('-pix_fmt')
  })
})

describe.skipIf(process.platform === 'win32')('probeHardwarePipeline and per-source fallback (POSIX wrappers)', () => {
  it('probes full CUDA conform once and caches capabilities, falling back to proxy-only when pad_cuda fails', async () => {
    const logFull = join(dir, 'probe-full.log')
    const fullWrap = shWrapper('probe-full', `echo "$*" >> "${logFull}"\nexit 0`)
    const toolsFull: Tools = { ffmpeg: fullWrap, ffprobe: 'ffprobe' }
    expect(await probeHardwarePipeline(toolsFull)).toEqual({ cudaConform: true, cudaProxy: true, cudaDecode: true })
    expect(await probeHardwarePipeline(toolsFull)).toEqual({ cudaConform: true, cudaProxy: true, cudaDecode: true })
    expect(readFileSync(logFull, 'utf8').trim().split('\n')).toHaveLength(1)

    // Without pad_cuda (older FFmpeg), probe falls back to cudaProxy + cudaDecode
    const noPadWrap = shWrapper('probe-nopad', 'case " $* " in *pad_cuda*) echo "No such filter: pad_cuda" >&2; exit 1;; esac\nexit 0')
    const toolsNoPad: Tools = { ffmpeg: noPadWrap, ffprobe: 'ffprobe' }
    expect(await probeHardwarePipeline(toolsNoPad)).toEqual({ cudaConform: false, cudaProxy: true, cudaDecode: true })

    // Explicit GPU choice clears cached pipeline probe alongside encoder probe
    const flagFile = join(dir, 'probe-toggle.txt')
    writeFileSync(flagFile, 'fail')
    const toggleWrap = shWrapper('probe-toggle', `if [ "$(cat "${flagFile}")" = "fail" ]; then echo "cuda unavailable" >&2; exit 1; fi\nexit 0`)
    const toolsToggle: Tools = { ffmpeg: toggleWrap, ffprobe: 'ffprobe' }
    expect(await probeHardwarePipeline(toolsToggle)).toEqual({ cudaConform: false, cudaProxy: false, cudaDecode: false })
    writeFileSync(flagFile, 'ok')
    await resolveVideoEncoding(toolsToggle, 'gpu')
    expect(await probeHardwarePipeline(toolsToggle)).toEqual({ cudaConform: true, cudaProxy: true, cudaDecode: true })
  })

  it.skipIf(!has('ffmpeg') || !has('ffprobe'))(
    'falls back from CUDA decode to CPU decode + NVENC per clip without demoting the session to CPU',
    async () => {
      const src = join(dir, 'src-per-clip.mp4')
      execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=green:s=64x36:r=30', '-frames:v', '15', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-y', src])
      const callsLog = join(dir, 'per-clip-calls.log')
      const mapperJs = join(dir, 'per-clip-mapper.mjs')
      writeFileSync(
        mapperJs,
        `import { appendFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
const args = process.argv.slice(2)
appendFileSync(${JSON.stringify(callsLog)}, args.join(' ') + '\\n')
if (args.includes('lavfi')) process.exit(0)
if (args.includes('-hwaccel_output_format')) {
  console.error('Hardware is lacking required capabilities')
  process.exit(1)
}
const mapped = []
for (let i = 0; i < args.length; i++) {
  if (args[i] === 'h264_nvenc') mapped.push('libx264')
  else if (['-tune', '-rc', '-cq', '-b:v', '-no-scenecut', '-forced-idr'].includes(args[i])) i++
  else if (args[i] === '-preset') { mapped.push('-preset', 'veryfast'); i++ }
  else mapped.push(args[i])
}
const r = spawnSync('ffmpeg', mapped, { stdio: 'inherit' })
process.exit(r.status ?? 1)
`
      )
      const wrap = shWrapper('per-clip-fallback', `exec "${process.execPath}" "${mapperJs}" "$@"`)
      const tools: Tools = { ffmpeg: wrap, ffprobe: 'ffprobe', video: { preference: 'auto', encoder: 'h264_nvenc', reason: null } }
      const out = join(dir, 'per-clip-out.mp4')
      const res = await conformVideo(tools, src, out, { w: 64, h: 36 }, 30, false, 'h264_nvenc')
      expect(res).toEqual({ frames: 15, encoder: 'h264_nvenc' })
      // Session stays on NVENC with no fallback banner reason!
      expect(tools.video).toEqual({ preference: 'auto', encoder: 'h264_nvenc', reason: null })
      const lines = readFileSync(callsLog, 'utf8').trim().split('\n')
      expect(lines.some(l => l.includes('-hwaccel_output_format cuda') && l.includes('src-per-clip.mp4'))).toBe(true)
      expect(lines.some(l => !l.includes('-hwaccel') && l.includes('h264_nvenc') && l.includes('src-per-clip.mp4'))).toBe(true)

      const proxyOut = join(dir, 'per-clip-proxy.mp4')
      await proxyOf(tools, src, proxyOut, 'video')
      expect(existsSync(proxyOut)).toBe(true)
      expect(tools.video).toEqual({ preference: 'auto', encoder: 'h264_nvenc', reason: null })
    },
    60_000
  )

  it.skipIf(!has('ffmpeg') || !has('ffprobe'))(
    'uses cuda-decode (not zero-copy cuda) for clips with display rotation so orientation matches CPU',
    async () => {
      const raw = join(dir, 'rot-raw.mp4')
      const rot = join(dir, 'rot90.mp4')
      execFileSync('ffmpeg', [
        '-v', 'error', '-y',
        '-f', 'lavfi', '-i', 'color=c=red:s=320x90:r=30:d=0.5',
        '-f', 'lavfi', '-i', 'color=c=blue:s=320x90:r=30:d=0.5',
        '-filter_complex', '[0:v][1:v]vstack',
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', raw
      ])
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-display_rotation', '90', '-i', raw, '-c', 'copy', rot])

      const callsLog = join(dir, 'rot-calls.log')
      const mapperJs = join(dir, 'rot-mapper.mjs')
      writeFileSync(
        mapperJs,
        `import { appendFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
const args = process.argv.slice(2)
appendFileSync(${JSON.stringify(callsLog)}, args.join(' ') + '\\n')
if (args.includes('lavfi')) process.exit(0)
const mapped = []
for (let i = 0; i < args.length; i++) {
  if (args[i] === '-hwaccel') i++
  else if (args[i] === 'h264_nvenc') mapped.push('libx264')
  else if (['-tune', '-rc', '-cq', '-b:v', '-no-scenecut', '-forced-idr'].includes(args[i])) i++
  else if (args[i] === '-preset') { mapped.push('-preset', 'veryfast'); i++ }
  else mapped.push(args[i])
}
const r = spawnSync('ffmpeg', mapped, { stdio: 'inherit' })
process.exit(r.status ?? 1)
`
      )
      const wrap = shWrapper('rot-check', `exec "${process.execPath}" "${mapperJs}" "$@"`)
      const tools: Tools = { ffmpeg: wrap, ffprobe: 'ffprobe', video: { preference: 'auto', encoder: 'h264_nvenc', reason: null } }
      const out = join(dir, 'rot-out.mp4')
      await conformVideo(tools, rot, out, { w: 320, h: 180 }, 30, false, 'h264_nvenc')
      const lines = readFileSync(callsLog, 'utf8').trim().split('\n')
      const clipCall = lines.find(l => l.includes('rot90.mp4')) ?? ''
      expect(clipCall).toContain('-hwaccel cuda')
      expect(clipCall).not.toContain('-hwaccel_output_format')
    },
    60_000
  )

  it.skipIf(!has('ffmpeg') || !has('ffprobe'))(
    'counts exact conform invocations across shared scenes and full-quality export',
    async () => {
      const folder = mkdtempSync(join(tmpdir(), 'studio-count-conform-'))
      const src = join(folder, 'drone.mp4')
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=30:d=2', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', src])
      const conformLog = join(dir, 'count-conform.log')
      const counterJs = join(dir, 'count-conform.mjs')
      writeFileSync(
        counterJs,
        `import { appendFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
const args = process.argv.slice(2)
if (args.includes(${JSON.stringify(src)}) && args.some(a => a.includes('fps='))) {
  appendFileSync(${JSON.stringify(conformLog)}, args.at(-1) + '\\n')
}
const r = spawnSync('ffmpeg', args, { stdio: 'inherit' })
process.exit(r.status ?? 1)
`
      )
      const countingFfmpeg = shWrapper('count-conform', `exec "${process.execPath}" "${counterJs}" "$@"`)
      const tools: Tools = { ffmpeg: countingFfmpeg, ffprobe: 'ffprobe', video: { preference: 'cpu', encoder: 'libx264', reason: null } }
      let t = 1_000_000
      const p = new Production({
        folder,
        tools: () => tools,
        renderer: { render: async () => ({ stale: true }), frames: async () => [] },
        reach: { capabilities: () => ({ live: true, why: '' }), poke: async () => ({ ok: true }) },
        watch: false,
        now: () => (t += 1000),
        person: 'tester'
      })
      try {
        p.setStage({ w: 320, h: 180 })
        p.setPlanFrom(
          {
            rate: 30,
            scenes: [
              { id: 'shotA', file: 'drone.mp4', in_s: 0, out_s: 0.5 },
              { id: 'shotB', file: 'drone.mp4', in_s: 0.5, out_s: 1.0 },
              { id: 'shotC', file: 'drone.mp4', in_s: 1.0, out_s: 1.5, ops: [{ op: 'flip', h: true }] }
            ]
          },
          { files: true, by: 'tester' }
        )
        const cut = await waitFor(() => {
          const c = p.view('', null).cuts.working
          return c?.file && c.items.length === 3 ? c : undefined
        }, 30_000)
        expect(cut?.frames).toBe(45)
        // 1 preview conform for all 3 scenes (not 3!)
        expect(readFileSync(conformLog, 'utf8').trim().split('\n').filter(Boolean)).toHaveLength(1)

        const dest = join(folder, 'export.mp4')
        const exported = await p.exportCut('working', dest, cut!.key)
        expect(exported.done).toBe(true)
        expect(exported.fromPreview).toBeUndefined()
        // 1 preview + 1 full-res export conform for all 3 shots (not 6!)
        expect(readFileSync(conformLog, 'utf8').trim().split('\n').filter(Boolean)).toHaveLength(2)
      } finally {
        p.close()
        await p.settled()
        rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
      }
    },
    60_000
  )
})

describe.skipIf(!has('ffmpeg') || !has('ffprobe'))('live GPU hardware verification (when NVENC is available)', () => {
  it('conforms 100fps clip via CUDA zero-copy with exact timing, BT.709, GOP=15, concat compatibility, yuv444p fallback, and rotation', async () => {
    const tools: Tools = { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe' }
    const probe = await probeHardwareEncoder(tools)
    if (!probe.ok) return // Skip on CI runners without an NVIDIA GPU
    tools.video = { preference: 'auto', encoder: 'h264_nvenc', reason: null }
    const pipe = await probeHardwarePipeline(tools)
    expect(pipe.cudaConform).toBe(true)

    // 1. 100 fps 4:3 clip -> 30 fps 960x540 conformed clip via CUDA zero-copy
    const src100 = join(dir, 'live-100fps.mp4')
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=640x480:r=100:d=2', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', src100])
    const out100 = join(dir, 'live-100fps-out.mp4')
    const res = await conformVideo(tools, src100, out100, { w: 1920, h: 1080 }, 30, false, 'h264_nvenc')
    expect(res).toEqual({ frames: 60, encoder: 'h264_nvenc' })
    const meta = execFileSync('ffprobe', [
      '-v', 'error', '-select_streams', 'v:0',
      '-show_entries', 'stream=width,height,sample_aspect_ratio,pix_fmt,color_space,color_range',
      '-of', 'csv=p=0', out100
    ])
      .toString()
      .trim()
    expect(meta).toBe('960,540,1:1,yuv420p,tv,bt709')

    // Verify GOP=15 and zero B-frames
    const ftypes = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'frame=key_frame,pict_type', '-of', 'csv=p=0', out100])
      .toString()
      .trim()
      .split(/\r?\n/)
    expect(ftypes).toHaveLength(60)
    expect(ftypes.filter(l => l.endsWith(',B'))).toHaveLength(0)
    expect(ftypes.map((l, i) => (l.startsWith('1,') ? i : -1)).filter(i => i >= 0)).toEqual([0, 15, 30, 45])

    // Verify byte-for-byte GOP-copy Cut assembly with partial-GOP CPU-filtered NVENC edges
    const a = await assemble(tools, join(dir, 'live-parts'), join(dir, 'live-cuts'), [{ file: out100, in: 5, out: 52, encoded: 'h264_nvenc' }], null, 0, 30)
    expect(a.frames).toBe(47)
    expect(await probeFrames(tools, a.file)).toBe(47)

    // Verify video proxy via CUDA zero-copy
    const proxyOut = join(dir, 'live-proxy.mp4')
    await proxyOf(tools, src100, proxyOut, 'video')
    expect(existsSync(proxyOut)).toBe(true)

    // 2. Real yuv444p H.264 clip (unsupported by NVDEC) falls back cleanly to CPU decode + NVENC without demoting session
    const src444 = join(dir, 'live-444.mp4')
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=blue:s=320x180:r=30:d=1', '-c:v', 'libx264', '-pix_fmt', 'yuv444p', src444])
    const out444 = join(dir, 'live-444-out.mp4')
    const res444 = await conformVideo(tools, src444, out444, { w: 320, h: 180 }, 30, false, 'h264_nvenc')
    expect(res444).toEqual({ frames: 30, encoder: 'h264_nvenc' })
    expect(tools.video).toEqual({ preference: 'auto', encoder: 'h264_nvenc', reason: null })

    // 3. Real rotated 90° clip preserves upright orientation (black pillarbox bars on left/right, red/blue split horizontally)
    const rawRot = join(dir, 'live-rot-raw.mp4')
    const srcRot = join(dir, 'live-rot90.mp4')
    execFileSync('ffmpeg', [
      '-v', 'error', '-y',
      '-f', 'lavfi', '-i', 'color=c=red:s=640x180:r=30:d=0.5',
      '-f', 'lavfi', '-i', 'color=c=blue:s=640x180:r=30:d=0.5',
      '-filter_complex', '[0:v][1:v]vstack',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', rawRot
    ])
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-display_rotation', '90', '-i', rawRot, '-c', 'copy', srcRot])
    const outRot = join(dir, 'live-rot90-out.mp4')
    await conformVideo(tools, srcRot, outRot, { w: 960, h: 540 }, 30, false, 'h264_nvenc')
    const rgb = execFileSync('ffmpeg', ['-v', 'error', '-i', outRot, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 4 * 1024 * 1024 })
    const px = (x: number, y: number) => {
      const o = (y * 960 + x) * 3
      return [rgb[o], rgb[o + 1], rgb[o + 2]]
    }
    // Left pillarbox bar is black; middle left is red, middle right is blue (matching CPU autorotation)
    expect(Math.max(...px(100, 270))).toBeLessThan(20)
    expect(px(400, 270)[0]).toBeGreaterThan(200)
    expect(px(560, 270)[2]).toBeGreaterThan(200)
  }, 60_000)
})

describe.skipIf(!has('ffmpeg') || !has('ffprobe'))('shared conformed-clip reuse in Production', () => {
  const open = (folder: string, tools: Tools) => {
    let t = 1_000_000
    const renderer: SceneRenderer = { render: async () => ({ stale: true }), frames: async () => [] }
    const reach: AgentReach = { capabilities: () => ({ live: true, why: '' }), poke: async () => ({ ok: true }) }
    return new Production({ folder, tools: () => tools, renderer, reach, watch: false, now: () => (t += 1000), person: 'tester' })
  }

  it('reuses a single conformed clip across plain scenes, composed scenes, and full-quality export', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'studio-reuse-'))
    const src = join(folder, 'drone.mp4')
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=30:d=2', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', src])
    const tools: Tools = { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe', video: { preference: 'cpu', encoder: 'libx264', reason: null } }
    const p = open(folder, tools)
    try {
      p.setStage({ w: 320, h: 180 })
      p.setPlanFrom(
        {
          rate: 30,
          scenes: [
            { id: 'shotA', file: 'drone.mp4', in_s: 0, out_s: 0.5 },
            { id: 'shotB', file: 'drone.mp4', in_s: 0.5, out_s: 1.0 },
            { id: 'shotC', file: 'drone.mp4', in_s: 1.0, out_s: 1.5, ops: [{ op: 'flip', h: true }] }
          ]
        },
        { files: true, by: 'tester' }
      )
      const cut = await waitFor(() => {
        const c = p.view('', null).cuts.working
        return c?.file && c.items.length === 3 ? c : undefined
      }, 30_000)
      expect(cut?.frames).toBe(45)

      const view = p.view('', null)
      const rA = view.scenes.shotA.renders.at(-1)!
      const rB = view.scenes.shotB.renders.at(-1)!
      const rC = view.scenes.shotC.renders.at(-1)!
      expect(rA.file).toBe(rB.file)
      expect(rC.baseFile).toBe(rA.file)
      // shotB reused shotA's conformed clip without re-conforming
      expect(view.log.some(l => l.m.includes('shotB') && l.m.includes('reused conformed clip'))).toBe(true)

      // Adding a 4th audition scene reuses the same file without touching its mtime
      const mtimeBefore = statSync(rA.file).mtimeMs
      p.setPlanFrom({ edit: [{ id: 'shotD', file: 'drone.mp4', in_s: 1.5, out_s: 2.0 }] }, { files: true, by: 'tester' })
      await waitFor(() => (p.view('', null).scenes.shotD?.renders.length ? true : undefined), 20_000)
      expect(p.view('', null).scenes.shotD.renders.at(-1)!.file).toBe(rA.file)
      expect(statSync(rA.file).mtimeMs).toBe(mtimeBefore)

      // Full-quality export succeeds with exact frame count and zero preview fallbacks
      const cut4 = await waitFor(() => {
        const c = p.view('', null).cuts.working
        return c?.file && c.items.length === 4 ? c : undefined
      }, 20_000)
      const dest = join(folder, 'export.mp4')
      const exported = await p.exportCut('working', dest, cut4!.key)
      expect(exported.done).toBe(true)
      expect(exported.fromPreview).toBeUndefined()
      expect(await probeFrames(tools, dest)).toBe(60)
    } finally {
      p.close()
      await p.settled()
      rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
    }
  }, 60_000)

  it('keeps a shared conformed clip on disk when another scene prunes its older render, and refuses unrecorded orphans', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'studio-prune-shared-'))
    const clip1 = join(folder, 'clip1.mp4')
    const clip2 = join(folder, 'clip2.mp4')
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=64x36:r=30:d=0.5', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', clip1])
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=blue:s=64x36:r=30:d=0.5', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', clip2])
    const tools: Tools = { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe', video: { preference: 'cpu', encoder: 'libx264', reason: null } }
    const p = open(folder, tools)
    try {
      p.setStage({ w: 64, h: 36 })
      p.setPlanFrom(
        {
          rate: 30,
          scenes: [
            { id: 's1', file: 'clip1.mp4' },
            { id: 's2', file: 'clip1.mp4' }
          ]
        },
        { files: true, by: 'tester' }
      )
      await waitFor(() => (p.view('', null).scenes.s2?.renders.length ? true : undefined), 20_000)
      const sharedFile = p.view('', null).scenes.s1.renders.at(-1)!.file
      expect(p.view('', null).scenes.s2.renders.at(-1)!.file).toBe(sharedFile)
      expect(existsSync(sharedFile)).toBe(true)

      // Push s1 through 9 different clip versions so earlier Working Cuts roll past the 6-cut history and s1 prunes clip1
      for (let i = 0; i < 9; i++) {
        const prevHash = p.view('', null).scenes.s1.hash
        const f = join(folder, `other-${i}.mp4`)
        execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=0x1020${(10 + i * 20).toString(16).padStart(2, '0')}:s=64x36:r=30:d=0.3`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', f])
        p.setPlanFrom({ edit: [{ id: 's1', file: `other-${i}.mp4` }] }, { files: true, by: 'tester' })
        await waitFor(() => {
          const v = p.view('', null)
          return v.scenes.s1.hash !== prevHash && v.scenes.s1.renders.some(r => r.hash === v.scenes.s1.hash) && v.cuts.working?.items[0]?.hash === v.scenes.s1.hash ? true : undefined
        }, 20_000)
      }
      // s1 dropped its render referencing sharedFile, but s2 STILL uses it -> must NOT be deleted!
      expect(p.view('', null).scenes.s1.renders.some(r => r.file === sharedFile)).toBe(false)
      expect(existsSync(sharedFile)).toBe(true)

      // Unrecorded orphan at renders/clip-<hash>-libx264.mp4 is replaced rather than adopted
      const orphanFolder = mkdtempSync(join(tmpdir(), 'studio-shared-orphan-'))
      const bad = join(dir, 'bad-4f.mp4')
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=yellow:s=64x36:r=30', '-frames:v', '4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', bad])
      cpSync(clip2, join(orphanFolder, 'clip2.mp4'))
      let ready = false
      const p2 = new Production({
        folder: orphanFolder,
        tools: () => (ready ? tools : null),
        renderer: { render: async () => ({ stale: true }), frames: async () => [] },
        reach: { capabilities: () => ({ live: true, why: '' }), poke: async () => ({ ok: true }) },
        watch: false,
        person: 'tester'
      })
      try {
        p2.setStage({ w: 64, h: 36 })
        p2.setPlanFrom({ rate: 30, scenes: [{ id: 'clip', file: 'clip2.mp4' }] }, { files: true, by: 'tester' })
        const hash = await waitFor(() => p2.view('', null).scenes.clip?.hash, 10_000)
        expect(hash).toBeTruthy()
        mkdirSync(join(orphanFolder, DATA_DIR, 'renders'), { recursive: true })
        cpSync(bad, join(orphanFolder, DATA_DIR, 'renders', `clip-${hash}-libx264.mp4`))
        ready = true
        p2.enqueue('clip')
        const rec = await waitFor(() => p2.view('', null).scenes.clip?.renders.at(-1), 20_000)
        expect(rec?.frames).toBe(15)
      } finally {
        p2.close()
        await p2.settled()
        rmSync(orphanFolder, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
      }
    } finally {
      p.close()
      await p.settled()
      rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
    }
  }, 90_000)

  it('skips a scene dropped from the plan before kick dequeues it', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'studio-drop-queued-'))
    const clip1 = join(folder, 'clip1.mp4')
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=64x36:r=30:d=0.5', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', clip1])
    let ready = false
    const renderedPages: string[] = []
    const tools: Tools = { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe', video: { preference: 'cpu', encoder: 'libx264', reason: null } }
    const p = new Production({
      folder,
      tools: () => (ready ? tools : null),
      renderer: {
        render: async url => {
          renderedPages.push(url)
          return { stale: true }
        },
        frames: async () => []
      },
      reach: { capabilities: () => ({ live: true, why: '' }), poke: async () => ({ ok: true }) },
      watch: false,
      person: 'tester'
    })
    try {
      p.setStage({ w: 64, h: 36 })
      p.setPlanFrom({ rate: 30, scenes: [{ id: 'dropped', file: 'clip1.mp4' }] }, { files: true, by: 'tester' })
      await waitFor(() => p.view('', null).scenes.dropped?.hash, 10_000)
      // Remove 'dropped' from the plan while it is still queued, then make tools available
      p.setPlanFrom({ rate: 30, scenes: [] }, { files: true, by: 'tester' })
      ready = true
      void (p as unknown as { kick: () => Promise<void> }).kick()
      await p.settled()
      // Neither conformed nor mis-dispatched as a page scene
      expect(p.view('', null).scenes.dropped.renders).toHaveLength(0)
      expect(renderedPages).toEqual([])
    } finally {
      p.close()
      await p.settled()
      rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
    }
  }, 30_000)
})
