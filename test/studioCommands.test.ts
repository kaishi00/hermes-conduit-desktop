import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanRender, commandKey, commandLine, fill, progressOf, renderHash, runCommand } from '../src/main/studio/commands'
import { Production, memoryTrust, type AgentReach, type CommandTrust, type SceneRenderer } from '../src/main/studio/production'

const hasFfmpeg = (() => {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()

const dirs: string[] = []
const alive: Production[] = []
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'studio-cmd-'))
  dirs.push(d)
  return d
}
afterEach(async () => {
  await new Promise(r => setTimeout(r, 60))
  for (const p of alive.splice(0)) p.close()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('render blocks', () => {
  it('takes a command with {out}, the known placeholders and inputs inside the folder', () => {
    const folder = tmp()
    expect(cleanRender({ cmd: 'npx', args: ['hyperframes', 'render', 'scenes/c40.html', '-o', '{out}', '--fps', '{fps}', '--size', '{w}x{h}'], inputs: ['scenes/c40.html', './Clips/../Clips/clip11.mp4'] }, folder)).toEqual({
      cmd: 'npx',
      args: ['hyperframes', 'render', 'scenes/c40.html', '-o', '{out}', '--fps', '{fps}', '--size', '{w}x{h}'],
      inputs: ['scenes/c40.html', 'Clips/clip11.mp4']
    })
    expect(() => cleanRender({ cmd: 'blender', args: ['-b', 'x.blend'] }, folder)).toThrow(/\{out\}/)
    expect(() => cleanRender({ cmd: 'x', args: ['{out}', '{secret}'] }, folder)).toThrow(/\{secret\}/)
    expect(() => cleanRender({ cmd: 'x', args: ['{out}'], inputs: ['../../etc/passwd'] }, folder)).toThrow(/outside/)
    expect(() => cleanRender({ cmd: 'x', args: ['{out}'], ext: 'exe' }, folder)).toThrow(/ext/)
    expect(() => cleanRender({ cmd: '', args: ['{out}'] }, folder)).toThrow(/cmd/)
  })

  it('fills the placeholders, shows the line as the person approves it, and keys approvals by that line', () => {
    expect(fill(['-o', '{out}', '{w}x{h}', '{nope}'], { out: '/o.mp4', fps: '24', w: '1920', h: '1080', from: '', to: '', scene: 'c1' })).toEqual(['-o', '/o.mp4', '1920x1080', '{nope}'])
    expect(commandLine({ cmd: 'blender', args: ['-b', 'my shot.blend', '-o', '{out}'] })).toBe('blender -b "my shot.blend" -o {out}')
    expect(commandKey({ cmd: 'a', args: ['{out}'] })).toBe(commandKey({ cmd: 'a', args: ['{out}'] }))
    expect(commandKey({ cmd: 'a', args: ['{out}'] })).not.toBe(commandKey({ cmd: 'a', args: ['{out}', '-v'] }))
  })

  it.skipIf(process.platform === 'win32')('stops a command that goes quiet, saying so, and keeps one that talks', async () => {
    const d = tmp()
    const hung = await runCommand('sleep', ['30'], { cwd: d, log: join(d, 'a.log'), onProgress: () => {}, quietMs: 200 }).done
    expect(hung.ok).toBe(false)
    expect(hung.ok ? '' : hung.why).toContain('wrote nothing')
    const talks = await runCommand('sh', ['-c', 'for i in 1 2 3 4; do echo $i; sleep 0.1; done'], { cwd: d, log: join(d, 'b.log'), onProgress: () => {}, quietMs: 300 }).done
    expect(talks.ok).toBe(true)
  })

  it('reads progress the way tools print it', () => {
    expect(progressOf('Rendered 42%')).toBe(0.42)
    expect(progressOf('Fra:12 Mem:200M | frame 12/96')).toBe(0.125)
    expect(progressOf('Rendering frame 30 of 60')).toBe(0.5)
    expect(progressOf('nothing here')).toBeNull()
  })

  it('a render is its command, the placeholders and what its inputs hold', () => {
    const folder = tmp()
    writeFileSync(join(folder, 'a.html'), 'one')
    const spec = { cmd: 'x', args: ['{out}'], inputs: ['a.html'] }
    const vars = { fps: '24', w: '1920', h: '1080', from: '', to: '', scene: 's' }
    const sum = () => null
    const a = renderHash(spec, folder, vars, sum)
    writeFileSync(join(folder, 'a.html'), 'two!')
    const b = renderHash(spec, folder, vars, sum)
    expect(a).not.toEqual(b)
    expect(renderHash(spec, folder, { ...vars, fps: '30' }, sum)).not.toEqual(b)
    expect(renderHash({ ...spec, inputs: ['gone.html'] }, folder, vars, sum)).toEqual({ missing: 'gone.html' })
  })
})

function production(folder: string, trust?: CommandTrust) {
  const renderer: SceneRenderer = { render: async () => ({ frames: 0 }), frames: async () => [] }
  const reach: AgentReach = { capabilities: () => ({ live: true, why: '' }), poke: async () => ({ ok: true }) }
  let t = 1_000_000
  const p = new Production({ folder, tools: () => ({ ffmpeg: 'ffmpeg', ffprobe: 'ffprobe' }), renderer, reach, watch: false, now: () => (t += 1000), person: 'Eric', trust, clipPage: (id, scene) => `http://127.0.0.1:1/p/${id}/clip/${scene}?k=key` })
  alive.push(p)
  return p
}

const until = async (ok: () => boolean, ms = 20_000) => {
  for (const end = Date.now() + ms; !ok() && Date.now() < end; ) await new Promise(r => setTimeout(r, 100))
  return ok()
}

describe.skipIf(!hasFfmpeg || process.platform === 'win32')('a scene another tool renders', () => {
  it('waits for the person to allow its command, renders, renders again when an input changes, and says why it failed', async () => {
    const folder = tmp()
    const p = production(folder)
    writeFileSync(join(folder, 'color.txt'), 'red')
    // the "tool": FFmpeg drawing a colour read from its input file, at the size and rate Studio gives it
    const script = join(folder, 'draw.sh')
    writeFileSync(script, '#!/bin/sh\nset -e\necho "frame 1/2"\nffmpeg -v error -f lavfi -i "color=c=$(cat color.txt):s=$2:r=$3" -t 1 -pix_fmt yuv420p -y "$1"\necho "100%"\n')
    execFileSync('chmod', ['+x', script])
    p.setPlanFrom({ rate: 24, scenes: [{ id: 'card', render: { cmd: './draw.sh', args: ['{out}', '{w}x{h}', '{fps}'], inputs: ['color.txt'] } }] }, { files: true, by: 'Claude' })
    // an agent can name a command; nothing runs until the person says so
    expect(await until(() => !!p.view('', null).scenes.card?.error)).toBe(true)
    expect(p.view('', null).scenes.card.error).toMatch(/waiting for Eric to allow/)
    expect(p.view('', null).commands).toEqual([{ key: expect.any(String), line: './draw.sh {out} {w}x{h} {fps}', allowed: null, scenes: ['card'] }])
    expect((p.planView().scenes[0] as { render_state: string }).render_state).toMatch(/waiting for Eric/)
    expect(p.view('', null).scenes.card.renders).toHaveLength(0)
    expect(p.answerCommand(p.view('', null).commands[0].key, true)).toBe(true)
    expect(await until(() => (p.view('', null).cuts.working?.frames ?? 0) === 24)).toBe(true)
    const v1 = p.view('', null).scenes.card
    expect(v1.renders).toHaveLength(1)
    expect(p.mediaFile('card')).toMatch(/cmd-card-.*\.mp4$/)
    expect((p.planView().scenes[0] as { render_state: string }).render_state).toMatch(/rendered/)
    // an input changes: the next version renders by itself, the answer kept
    writeFileSync(join(folder, 'color.txt'), 'blue')
    p.rescan()
    expect(await until(() => p.view('', null).scenes.card.renders.length === 2)).toBe(true)
    expect(p.view('', null).scenes.card.version).toBe(2)
    // a command that fails says so with its last lines
    writeFileSync(join(folder, 'color.txt'), 'not-a-colour')
    p.rescan()
    expect(await until(() => /stopped/.test(p.view('', null).scenes.card.error ?? ''))).toBe(true)
    expect(p.view('', null).scenes.card.error).toMatch(/frame 1\/2|not-a-colour|Invalid|Unable/i)
    // an input gone: the agent hears what the command waits for, not the last run's result
    rmSync(join(folder, 'color.txt'))
    p.rescan()
    expect((p.planView().scenes[0] as { render_state: string }).render_state).toBe("waiting for color.txt, which isn't there")
  }, 60_000)

  it('stops a running command when the production closes, so quitting leaves nothing behind', async () => {
    const folder = tmp()
    const p = production(folder)
    // the "tool" writes its pid, then runs far longer than the test
    p.setPlanFrom({ scenes: [{ id: 'slow', render: { cmd: 'sh', args: ['-c', 'echo $$ > pid; exec sleep 30', '{out}'] } }] }, { files: true, by: 'Claude' })
    expect(await until(() => p.view('', null).commands.length === 1)).toBe(true)
    p.answerCommand(p.view('', null).commands[0].key, true)
    expect(await until(() => existsSync(join(folder, 'pid')) && readFileSync(join(folder, 'pid'), 'utf8').trim() !== '')).toBe(true)
    const pid = Number(readFileSync(join(folder, 'pid'), 'utf8'))
    const alive = (n: number) => {
      try {
        process.kill(n, 0)
        return true
      } catch {
        return false
      }
    }
    expect(alive(pid)).toBe(true)
    p.close()
    // at once, not at the next half-second check, which a quitting app never reaches
    expect(await until(() => !alive(pid), 300)).toBe(true)
  }, 30_000)

  it('takes the person\'s answer from Conduit\'s own data, never from the production folder', async () => {
    const folder = tmp()
    const spec = { cmd: 'sh', args: ['-c', 'touch ran', '{out}'] }
    // a folder from someone else, its state already saying the command is allowed
    mkdirSync(join(folder, '.conduit-studio'), { recursive: true })
    writeFileSync(join(folder, '.conduit-studio', 'state.json'), JSON.stringify({ commands: { [commandKey(spec)]: { line: 'sh -c touch ran {out}', allowed: true, at: 1 } } }))
    writeFileSync(join(folder, '.conduit-studio', 'cut.json'), JSON.stringify({ page: null, scenes: [{ id: 'x', render: spec }], music: null }))
    const trust = memoryTrust()
    const p = production(folder, trust)
    p.rescan()
    expect(await until(() => p.view('', null).commands.length === 1)).toBe(true)
    expect(p.view('', null).commands[0].allowed).toBeNull()
    await new Promise(r => setTimeout(r, 300))
    expect(existsSync(join(folder, 'ran'))).toBe(false)
    // the person's answer is kept outside the folder, and the folder's state never carries one
    p.answerCommand(p.view('', null).commands[0].key, false)
    p.close()
    expect(JSON.parse(readFileSync(join(folder, '.conduit-studio', 'state.json'), 'utf8')).commands).toBeUndefined()
    expect(trust.get(resolve(folder), commandKey(spec))?.allowed).toBe(false)
    const again = production(folder, trust)
    again.rescan()
    expect(await until(() => again.view('', null).commands[0]?.allowed === false)).toBe(true)
  }, 30_000)

  it('a command the person turned down never runs, a bot can\'t name one, and {from} {to} renders just the stretch', async () => {
    const folder = tmp()
    const p = production(folder)
    writeFileSync(join(folder, 'touched'), '')
    p.setPlanFrom({ scenes: [{ id: 'x', render: { cmd: 'sh', args: ['-c', 'touch ran; exit 1', '{out}'] } }] }, { files: true, by: 'Claude' })
    expect(await until(() => p.view('', null).commands.length === 1 && !!p.view('', null).scenes.x?.error)).toBe(true)
    p.answerCommand(p.view('', null).commands[0].key, false)
    await new Promise(r => setTimeout(r, 300))
    expect(existsSync(join(folder, 'ran'))).toBe(false)
    expect(p.view('', null).scenes.x.error).toMatch(/didn't allow/)
    expect(() => p.setPlanFrom({ edit: [{ id: 'y', render: { cmd: 'sh', args: ['{out}'] } }] }, { files: false, by: 'Nahida' })).toThrow(/computer/)
    // a clip and a command at once is one too many
    writeFileSync(join(folder, 'a.mp4'), 'a')
    expect(() => p.setPlanFrom({ edit: [{ id: 'z', file: 'a.mp4', render: { cmd: 'sh', args: ['{out}'] } }] }, { files: true, by: 'Claude' })).toThrow(/not both/)
    // a command over just the used stretch: its file is the scene, start to end
    p.setPlanFrom(
      { rate: 24, scenes: [{ id: 'r', in_s: 1, out_s: 1.5, render: { cmd: 'ffmpeg', args: ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=s=160x90:r={fps}', '-ss', '{from}', '-to', '{to}', '-pix_fmt', 'yuv420p', '-y', '{out}'] } }] },
      { files: true, by: 'Claude' }
    )
    expect(await until(() => p.view('', null).commands.some(c => c.allowed === null))).toBe(true)
    p.answerCommand(p.view('', null).commands.find(c => c.allowed === null)!.key, true)
    expect(await until(() => (p.view('', null).cuts.working?.frames ?? 0) === 12)).toBe(true)
    expect(p.view('', null).cuts.working!.items[0]).toMatchObject({ in: 0, out: 12 })
  }, 60_000)
})
