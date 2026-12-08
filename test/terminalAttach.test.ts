import { describe, expect, it } from 'vitest'
import { attachInputFrame, attachListPath, attachSocketQuery, MAX_INPUT_BYTES, parseAttachFrame, parseAttachList, takeControlFrame } from '../src/renderer/src/state/terminalAttach'

describe('terminal-attach-v1 contract', () => {
  const session = { id: 'opaque', name: '<script>literal</script>', windows: 1, attached: 1 }
  it('uses profile exactly, with no replay offset, root or shell creation', () => {
    expect(attachListPath('work & play')).toContain('?profile=work%20%26%20play')
    expect(attachSocketQuery(session, 'work')).toEqual({ id: 'opaque', cols: '80', rows: '24', profile: 'work' })
    expect(JSON.parse(takeControlFrame())).toEqual({ type: 'control', action: 'take', takeover: false })
  })
  it('validates discovery and ignores invalid sessions', () => {
    expect(parseAttachList({ ok: true, available: true, sessions: [session, {}, null] }).sessions).toEqual([session])
    expect(parseAttachList({ ok: true, available: false, reason: 'off', sessions: [session] }).sessions).toEqual([])
    expect(() => parseAttachList({})).toThrow()
  })
  it('accepts viewer hello, output, control/error and exit frames', () => {
    expect(parseAttachFrame(JSON.stringify({ type: 'hello', session, mode: 'view' }))).toEqual({ type: 'hello', session, mode: 'view' })
    expect(parseAttachFrame(JSON.stringify({ type: 'hello', session, mode: 'control' }))).toBeNull()
    expect(parseAttachFrame('{"type":"control","mode":"control"}')).toEqual({ type: 'control', mode: 'control' })
    expect(parseAttachFrame('{"type":"error","code":"busy","message":"busy"}')).toMatchObject({ code: 'busy' })
    expect(parseAttachFrame('{"type":"exit"}')).toEqual({ type: 'exit' })
    const frame = parseAttachFrame(JSON.stringify({ type: 'output', b64: btoa('\x1b[2Jhello') }))
    expect(frame?.type === 'output' && new TextDecoder().decode(frame.bytes)).toBe('\x1b[2Jhello')
  })
  it('rejects malformed/oversized frames and bounds input by UTF-8 bytes', () => {
    for (const frame of ['null', '[]', 'bad', '{"type":"output","b64":"%"}', 'x'.repeat(131073)]) expect(parseAttachFrame(frame)).toBeNull()
    expect(attachInputFrame('x'.repeat(MAX_INPUT_BYTES))).not.toBeNull()
    expect(attachInputFrame('é'.repeat(MAX_INPUT_BYTES))).toBeNull()
    expect(JSON.parse(attachInputFrame('\u0003\u001b[A')!)).toEqual({ type: 'input', data: '\u0003\u001b[A' })
  })
})
