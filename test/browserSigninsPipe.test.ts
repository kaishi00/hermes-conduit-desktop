import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import type { ChildProcess } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { callDevTools } from '../src/main/browserSignins'

/** A browser started with --remote-debugging-pipe, as far as callDevTools sees it: fd 3 in, fd 4 out. */
function fakeBrowser() {
  const input = new PassThrough()
  const output = new PassThrough()
  const child = Object.assign(new EventEmitter(), { exitCode: null as number | null, stdio: [null, null, null, input, output] })
  const sent: { id: number; method: string }[] = []
  input.on('data', (chunk: Buffer) => {
    for (const part of chunk.toString('utf8').split('\0').filter(Boolean)) sent.push(JSON.parse(part))
  })
  return { child: child as unknown as ChildProcess, emitter: child, input, output, sent }
}

const tick = () => new Promise(resolve => setTimeout(resolve, 0))

describe('DevTools over the pipe (desktop#1143)', () => {
  it('sends a NUL-ended command and takes its own answer, whatever else comes and however it is split', async () => {
    const browser = fakeBrowser()
    const answer = callDevTools(browser.child, 'Storage.getCookies', {}, 1_000)
    await tick()
    expect(browser.sent).toMatchObject([{ method: 'Storage.getCookies' }])
    const id = browser.sent[0].id
    browser.output.write(`${JSON.stringify({ id: id + 100, result: { cookies: ['not ours'] } })}\0{"id":${id},"res`)
    browser.output.write(`ult":{"cookies":[{"name":"sid"}]}}\0`)
    await expect(answer).resolves.toEqual({ cookies: [{ name: 'sid' }] })
  })

  it('rejects with the browser’s own error', async () => {
    const browser = fakeBrowser()
    const answer = callDevTools(browser.child, 'Storage.getCookies', {}, 1_000)
    await tick()
    browser.output.write(`${JSON.stringify({ id: browser.sent[0].id, error: { message: 'nope' } })}\0`)
    await expect(answer).rejects.toThrow('nope')
  })

  it('says no-start when the browser exits or its pipe breaks, and timeout when it never answers', async () => {
    const exits = fakeBrowser()
    const exited = callDevTools(exits.child, 'Storage.getCookies', {}, 1_000)
    exits.emitter.emit('exit', 1)
    await expect(exited).rejects.toThrow('no-start')

    const breaks = fakeBrowser()
    const broken = callDevTools(breaks.child, 'Storage.getCookies', {}, 1_000)
    breaks.output.emit('error', new Error('EPIPE'))
    await expect(broken).rejects.toThrow('no-start')

    // The browser's end of fd 3 gone: the write breaks, which ends the call as no-start rather than at the timeout (desktop#1162).
    const writes = fakeBrowser()
    const started = Date.now()
    const unwritable = callDevTools(writes.child, 'Storage.getCookies', {}, 5_000)
    writes.input.emit('error', new Error('EPIPE'))
    await expect(unwritable).rejects.toThrow('no-start')
    expect(Date.now() - started).toBeLessThan(4_000)

    const silent = fakeBrowser()
    await expect(callDevTools(silent.child, 'Storage.getCookies', {}, 20)).rejects.toThrow('timeout')
  })
})
