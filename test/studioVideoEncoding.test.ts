// Studio's video encoder: NVENC when a real encode proves it works, x264 otherwise, with the
// same fixed GOP and no B-frames either way, and a CPU fallback when a hardware encode fails.
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  GOP,
  assemble,
  conform,
  encodeArgs,
  fallBackToCpu,
  proxyArgs,
  resolveVideoEncoding,
  videoEncoder,
  type Tools
} from '../src/main/studio/media'

const dir = mkdtempSync(join(tmpdir(), 'studio-encoding-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

function script(name: string, body: string): string {
  const f = join(dir, name)
  writeFileSync(f, `#!/bin/sh\n${body}\n`)
  chmodSync(f, 0o755)
  return f
}

const has = (cmd: string) => {
  try {
    execFileSync(cmd, ['-version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

describe('encodeArgs', () => {
  it('keeps x264 flags for CPU and gives NVENC its own, with the same fixed GOP and no B-frames', () => {
    const cpu = encodeArgs(30)
    expect(cpu).toEqual(expect.arrayContaining(['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-g', String(GOP), '-bf', '0', '-r', '30']))
    const gpu = encodeArgs(30, 'h264_nvenc')
    expect(gpu).toEqual(
      expect.arrayContaining(['-c:v', 'h264_nvenc', '-preset', 'p4', '-rc', 'vbr', '-cq', '20', '-b:v', '0', '-g', String(GOP), '-bf', '0', '-no-scenecut', '1', '-forced-idr', '1', '-r', '30'])
    )
    expect(gpu).not.toContain('libx264')
    expect(gpu).not.toContain('veryfast')
    expect(gpu).not.toContain('-crf')
    expect(gpu).not.toContain('-sc_threshold')
    expect(gpu).not.toContain('-keyint_min')
  })
})

describe('proxyArgs', () => {
  it('gives video proxies NVENC with its own quality control, leaving stills and sounds alone', () => {
    const gpu = proxyArgs('video', 'in.mov', 'out.mp4', 'h264_nvenc')
    expect(gpu).toEqual(expect.arrayContaining(['-c:v', 'h264_nvenc', '-cq', '28', '-b:v', '0']))
    expect(gpu).not.toContain('libx264')
    expect(proxyArgs('video', 'in.mov', 'out.mp4')).toEqual(expect.arrayContaining(['-c:v', 'libx264', '-crf', '28']))
    expect(proxyArgs('image', 'in.png', 'out.jpg', 'h264_nvenc')).not.toContain('h264_nvenc')
    expect(proxyArgs('audio', 'in.wav', 'out.m4a', 'h264_nvenc')).not.toContain('h264_nvenc')
  })
})

describe('resolveVideoEncoding', () => {
  it('picks NVENC only after an actual encode succeeds, and probes once per FFmpeg', async () => {
    const count = join(dir, 'probe-count')
    const ok = script('ffmpeg-ok.sh', `echo x >> "${count}"\nexit 0`)
    const tools: Tools = { ffmpeg: ok, ffprobe: 'ffprobe' }
    expect(await resolveVideoEncoding(tools, 'auto')).toEqual({ preference: 'auto', encoder: 'h264_nvenc', reason: null })
    expect(await resolveVideoEncoding(tools, 'auto')).toEqual({ preference: 'auto', encoder: 'h264_nvenc', reason: null })
    expect(readFileSync(count, 'utf8').trim().split('\n')).toHaveLength(1)
  })

  it('probes again when GPU is chosen explicitly, so a driver that failed once can work again', async () => {
    const count = join(dir, 'probe-count-gpu')
    const file = join(dir, 'ffmpeg-gpu.sh')
    const write = (works: boolean) => {
      writeFileSync(file, `#!/bin/sh\necho x >> "${count}"\n${works ? 'exit 0' : 'echo "no NVENC" >&2\nexit 1'}\n`)
      chmodSync(file, 0o755)
    }
    write(false)
    const tools: Tools = { ffmpeg: file, ffprobe: 'ffprobe' }
    expect((await resolveVideoEncoding(tools, 'auto')).encoder).toBe('libx264')
    write(true)
    // the explicit choice probes again and finds the GPU working
    expect((await resolveVideoEncoding(tools, 'gpu')).encoder).toBe('h264_nvenc')
    expect((await resolveVideoEncoding(tools, 'auto')).encoder).toBe('h264_nvenc')
  })

  it('falls back to CPU with the FFmpeg reason when NVENC cannot encode', async () => {
    const fail = script('ffmpeg-fail.sh', 'echo "[h264_nvenc @ 0x1] Cannot load libcuda.so.1" >&2\nexit 1')
    const tools: Tools = { ffmpeg: fail, ffprobe: 'ffprobe' }
    const auto = await resolveVideoEncoding(tools, 'auto')
    expect(auto.preference).toBe('auto')
    expect(auto.encoder).toBe('libx264')
    expect(auto.reason).toContain('Cannot load libcuda.so.1')
    expect(await resolveVideoEncoding(tools, 'gpu')).toEqual({ preference: 'gpu', encoder: 'libx264', reason: auto.reason })
  })

  it('uses CPU without running the probe when CPU is chosen', async () => {
    const count = join(dir, 'cpu-count')
    const ok = script('ffmpeg-cpu.sh', `echo x >> "${count}"\nexit 0`)
    const tools: Tools = { ffmpeg: ok, ffprobe: 'ffprobe' }
    expect(await resolveVideoEncoding(tools, 'cpu')).toEqual({ preference: 'cpu', encoder: 'libx264', reason: null })
    expect(existsSync(count)).toBe(false)
  })
})

describe('fallBackToCpu', () => {
  it('remembers a failed hardware encode as the fallback reason for later encodes', () => {
    const tools: Tools = {
      ffmpeg: join(dir, 'never-run'),
      ffprobe: 'ffprobe',
      video: { preference: 'auto', encoder: 'h264_nvenc', reason: null }
    }
    fallBackToCpu(tools, new Error('FFmpeg stopped (1): [h264_nvenc] driver error'))
    expect(tools.video).toEqual({ preference: 'auto', encoder: 'libx264', reason: '[h264_nvenc] driver error' })
    expect(videoEncoder(tools)).toBe('libx264')
  })
})

describe.skipIf(!has('ffmpeg') || !has('ffprobe'))('runtime fallback', () => {
  it('retries a failed NVENC encode on x264 and switches the session to CPU', async () => {
    const wrapper = script('ffmpeg-wrapper.sh', 'case " $* " in *" h264_nvenc "*) echo "nvenc init failed" >&2; exit 1;; esac\nexec ffmpeg "$@"')
    const src = join(dir, 'src.mp4')
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=64x36:r=30', '-frames:v', '20', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-y', src])
    const tools: Tools = {
      ffmpeg: wrapper,
      ffprobe: 'ffprobe',
      video: { preference: 'auto', encoder: 'h264_nvenc', reason: null }
    }
    const out = join(dir, 'out.mp4')
    expect(await conform(tools, src, out, { w: 64, h: 36 }, 30)).toBe(20)
    expect(tools.video).toEqual({ preference: 'auto', encoder: 'libx264', reason: 'nvenc init failed' })
  }, 60_000)

  it('leaves the hardware encoder in place when the CPU retry fails too, so a different error is not blamed on it', async () => {
    const alwaysFail = script('ffmpeg-always-fail.sh', 'echo "no such file" >&2; exit 1')
    const tools: Tools = {
      ffmpeg: alwaysFail,
      ffprobe: 'ffprobe',
      video: { preference: 'auto', encoder: 'h264_nvenc', reason: null }
    }
    await expect(conform(tools, join(dir, 'missing.mp4'), join(dir, 'never.mp4'), { w: 64, h: 36 }, 30)).rejects.toThrow('no such file')
    expect(tools.video).toEqual({ preference: 'auto', encoder: 'h264_nvenc', reason: null })
  })

  it('keeps no Cut whose pieces were made with two encoders', async () => {
    const wrapper = script('ffmpeg-cut-wrapper.sh', 'case " $* " in *" h264_nvenc "*) echo "nvenc init failed" >&2; exit 1;; esac\nexec ffmpeg "$@"')
    const src = join(dir, 'cut-src.mp4')
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=64x36:r=30', '-frames:v', '60', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-y', src])
    const tools: Tools = {
      ffmpeg: wrapper,
      ffprobe: 'ffprobe',
      video: { preference: 'auto', encoder: 'h264_nvenc', reason: null }
    }
    // the shot was made with the CPU encoder, the Cut is made with the hardware one that fails here
    const items = [{ file: src, in: 0, out: 45, encoded: 'libx264' as const }]
    const cuts = join(dir, 'cuts-encoder-changed')
    await expect(assemble(tools, join(dir, 'parts-encoder-changed'), cuts, items, null)).rejects.toThrow('The video encoder changed')
    expect(readdirSync(cuts).filter(f => f.startsWith('cut-'))).toHaveLength(0)
  }, 60_000)
})
