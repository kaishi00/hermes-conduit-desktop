import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { MAX_GENUI_PAGE_BYTES, readGenuiPageResponse } from '../src/main/genuiPageResponse'

// Mirror the exact current producer envelope (core/board_page_html.py).
// The renderer below is synthetic; its source is never executed.
function fixture(renderer = '(()=>{const s="hello 🌎"})()', board = '[{"type":"text","text":"é\\u003c/script>"}]', state = '{"boardVersion":1,"current":true,"state":{}}') {
  const digest = createHash('sha256').update(renderer).digest('base64')
  const csp = `default-src 'none'; script-src 'sha256-${digest}'; style-src 'unsafe-inline'; connect-src 'none'; img-src 'none'; object-src 'none'; frame-src 'none'; worker-src 'none'; base-uri 'none'; form-action 'none'`
  const html = '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n' +
    `<meta http-equiv="Content-Security-Policy" content="${csp.replaceAll("'", '&#x27;')}">\n` +
    '<meta name="viewport" content="width=device-width, initial-scale=1">\n<meta name="referrer" content="no-referrer">\n' +
    '<title>GenUI board</title>\n</head>\n<body>\n<div id="hb-standalone-root"></div>\n' +
    `<script id="hb-standalone-data" type="application/json">${board}</script>\n` +
    `<script id="hb-standalone-state" type="application/json">${state}</script>\n<script>${renderer}</script>\n</body>\n</html>\n`
  const headers = new Headers({ 'content-type': 'text/html; charset=utf-8', 'x-hermes-genui-page': '1',
    'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'content-security-policy': csp })
  return { html, csp, headers }
}

describe('GenUI page response, not authorization', () => {
  it('accepts exact producer envelope without rewriting bytes', async () => {
    const { html, csp, headers } = fixture()
    expect(await readGenuiPageResponse(new Response(html, { headers }))).toEqual({ html, csp, boardVersion: 1 })
  })
  it('accepts fragmented UTF-8 stream', async () => {
    const { html, csp, headers } = fixture()
    const bytes = new TextEncoder().encode(html)
    const stream = new ReadableStream<Uint8Array>({ start(c) { for (const byte of bytes) c.enqueue(Uint8Array.of(byte)); c.close() } })
    expect(await readGenuiPageResponse(new Response(stream, { headers }))).toEqual({ html, csp, boardVersion: 1 })
  })
  it.each([301, 401, 404, 409, 500])('refuses status %s', async status => {
    const { html, headers } = fixture()
    await expect(readGenuiPageResponse(new Response(html, { status, headers }))).rejects.toThrow('Unsupported GenUI page response')
  })
  it.each([
    ['x-hermes-genui-page', '2'], ['x-hermes-genui-page', '1, 1'], ['content-type', 'application/json'],
    ['content-type', 'text/html; charset=latin1'], ['cache-control', 'public'], ['x-content-type-options', ''],
    ['referrer-policy', 'origin'], ['content-security-policy', "default-src 'none'"], ['content-length', '4000001'], ['content-length', '1, 2']
  ])('refuses invalid %s: %s', async (name, value) => {
    const { html, headers } = fixture()
    headers.set(name, value)
    await expect(readGenuiPageResponse(new Response(html, { headers }))).rejects.toThrow('Unsupported GenUI page response')
  })
  it('refuses missing response marker', async () => {
    const { html, headers } = fixture(); headers.delete('x-hermes-genui-page')
    await expect(readGenuiPageResponse(new Response(html, { headers }))).rejects.toThrow()
  })
  it('refuses already redirected response (not a pre-dispatch redirect guard)', async () => {
    const { html, headers } = fixture(); const response = new Response(html, { headers })
    Object.defineProperty(response, 'redirected', { value: true })
    await expect(readGenuiPageResponse(response)).rejects.toThrow()
  })
  it.each([
    (h: string) => h.replace('hello', 'changed'),
    (h: string) => h.replace('&#x27;none&#x27;', 'https:'),
    (h: string) => h.replace('<title>', '<script>alert(1)</script><title>'),
    (h: string) => h.replace('\\u003c/script>', '</script>'),
    (h: string) => h.replace('"current":true', '"current":false'),
    (h: string) => h + '<script>extra()</script>',
    () => '<html>login</html>',
    (h: string) => '\ufeff' + h
  ])('refuses incompatible or altered document envelope', async mutate => {
    const { html, headers } = fixture()
    await expect(readGenuiPageResponse(new Response(mutate(html), { headers }))).rejects.toThrow()
  })
  it('refuses malformed UTF-8', async () => {
    const { headers } = fixture()
    await expect(readGenuiPageResponse(new Response(Uint8Array.of(0xc0, 0xaf), { headers }))).rejects.toThrow()
  })
  it('accepts exactly the byte ceiling', async () => {
    const base = fixture('/*x*/')
    const n = MAX_GENUI_PAGE_BYTES - Buffer.byteLength(base.html)
    const { html, csp, headers } = fixture('/*x' + 'a'.repeat(n) + '*/')
    expect(Buffer.byteLength(html)).toBe(MAX_GENUI_PAGE_BYTES)
    expect(await readGenuiPageResponse(new Response(html, { headers }))).toEqual({ html, csp, boardVersion: 1 })
  })
  it('rejects streamed overflow even without content-length and cancels', async () => {
    const { headers } = fixture(); let cancelled = false; let count = 0
    const stream = new ReadableStream<Uint8Array>({ pull(c) { count++; c.enqueue(new Uint8Array(count === 1 ? MAX_GENUI_PAGE_BYTES : 1)) }, cancel() { cancelled = true } })
    await expect(readGenuiPageResponse(new Response(stream, { headers }))).rejects.toThrow()
    expect(cancelled).toBe(true)
  })
  it('counts UTF-8 bytes rather than JS length', async () => {
    const { html, headers } = fixture('/*' + 'é'.repeat(2_000_000) + '*/')
    expect(html.length).toBeLessThan(MAX_GENUI_PAGE_BYTES)
    expect(Buffer.byteLength(html)).toBeGreaterThan(MAX_GENUI_PAGE_BYTES)
    await expect(readGenuiPageResponse(new Response(html, { headers }))).rejects.toThrow()
  })
  it('refuses a body stream error without exposing its details', async () => {
    const { headers } = fixture()
    const stream = new ReadableStream<Uint8Array>({ start(c) { c.error(new Error('private transport detail')) } })
    await expect(readGenuiPageResponse(new Response(stream, { headers }))).rejects.toThrow('Unsupported GenUI page response')
  })
})

const editedBlocks = [{ type: 'text', text: 'fixture' }]
function editedFixture(board: unknown, boardVersion: unknown, state: unknown = {}, current = true) {
  const { html, headers } = fixture('(()=>{})()', JSON.stringify(board), JSON.stringify({ boardVersion, current, state }))
  return new Response(html, { headers })
}
describe('edited board red control', () => {
  it('accepts current version two', async () => {
    const page = await readGenuiPageResponse(editedFixture({ blocks: editedBlocks, version: 2 }, 2))
    expect(page.boardVersion).toBe(2)
  })
  it('rejects edited board disguised by a version-one snapshot', async () => {
    await expect(readGenuiPageResponse(editedFixture({ blocks: editedBlocks, version: 2 }, 1))).rejects.toThrow()
  })
  it('rejects version one with update metadata', async () => {
    await expect(readGenuiPageResponse(editedFixture({ blocks: editedBlocks, updated_at: 'fixture' }, 1))).rejects.toThrow()
  })
})
describe('edited page envelope, pictures remain disabled', () => {
  it.each([2, 7, Number.MAX_SAFE_INTEGER])('accepts matching safe version %s with update metadata', async version => {
    const page = await readGenuiPageResponse(editedFixture({ blocks: editedBlocks, version, updated_at: 'fixture' }, version))
    expect(page.boardVersion).toBe(version)
  })
  it.each([editedBlocks, { blocks: editedBlocks }, { blocks: editedBlocks, version: 1 }].map(board => ({ board })))('preserves valid version-one forms', async ({ board }) => {
    const page = await readGenuiPageResponse(editedFixture(board, 1, { '0:ticks': [true] }))
    expect(page.boardVersion).toBe(1)
  })
  it.each([0, -1, 1.5, '2', null, true, Number.MAX_SAFE_INTEGER + 1])('rejects invalid board version %s', async version => {
    await expect(readGenuiPageResponse(editedFixture({ blocks: editedBlocks, version }, 1))).rejects.toThrow()
  })
  it.each([null, false, 2, '', '  '])('rejects malformed updated_at %s', async updated_at => {
    await expect(readGenuiPageResponse(editedFixture({ blocks: editedBlocks, version: 2, updated_at }, 2))).rejects.toThrow()
  })
  it.each([[], {}, { blocks: [] }, { blocks: [null] }, { blocks: [{ type: ' ' }] }].map(board => ({ board })))('rejects malformed blocks', async ({ board }) => {
    await expect(readGenuiPageResponse(editedFixture(board, 1))).rejects.toThrow()
  })
  it.each([1, 3, '2', 2.5, null])('rejects mismatched snapshot version %s', async version => {
    await expect(readGenuiPageResponse(editedFixture({ blocks: editedBlocks, version: 2 }, version))).rejects.toThrow()
  })
  it.each([{ ticks: [true] }, { other: null }, [], null].map(state => ({ state })))('rejects edited snapshot with nonempty or invalid state', async ({ state }) => {
    await expect(readGenuiPageResponse(editedFixture({ blocks: editedBlocks, version: 2 }, 2, state))).rejects.toThrow()
  })
  it('rejects historical snapshot and legacy list claiming edited revision', async () => {
    await expect(readGenuiPageResponse(editedFixture({ blocks: editedBlocks, version: 2 }, 2, {}, false))).rejects.toThrow()
    await expect(readGenuiPageResponse(editedFixture(editedBlocks, 2))).rejects.toThrow()
  })
  it('refuses unsolicited photos even with matching HTTPS CSP', async () => {
    const { html, csp, headers } = fixture()
    const photoCsp = csp.replace("img-src 'none'", 'img-src https:')
    headers.set('content-security-policy', photoCsp)
    const changed = html.replace(csp.replaceAll("'", '&#x27;'), photoCsp.replaceAll("'", '&#x27;')).replace('id="hb-standalone-root"', 'id="hb-standalone-root" data-remote-images="1"')
    await expect(readGenuiPageResponse(new Response(changed, { headers }))).rejects.toThrow()
  })
})


function photoFixture(version = 1) {
  const board = JSON.stringify({ blocks: [{ type: 'images', images: [{ url: 'https://pictures.example/photo.png' }] }], version })
  const { html, csp, headers } = fixture('(()=>{})()', board, JSON.stringify({ boardVersion: version, current: true, state: {} }))
  const photoCsp = csp.replace("img-src 'none'", 'img-src https:')
  headers.set('content-security-policy', photoCsp)
  const photoHtml = html.replace(csp.replaceAll("'", '&#x27;'), photoCsp.replaceAll("'", '&#x27;')).replace('id="hb-standalone-root"', 'id="hb-standalone-root" data-remote-images="1"')
  return { html: photoHtml, csp: photoCsp, headers, board }
}

describe('photo permission red control', () => {
  it('accepts exact opted-in page', async () => {
    const { html, csp, headers, board } = photoFixture()
    expect(await readGenuiPageResponse(new Response(html, { headers }), true)).toEqual({ html, csp, boardVersion: 1, remoteImages: true, imageBoardJson: board })
  })
  it('rejects an off response to an opted-in request', async () => {
    const { html, headers } = fixture()
    await expect(readGenuiPageResponse(new Response(html, { headers }), true)).rejects.toThrow()
  })
})
describe('photo permission envelope', () => {
  it('does not change edited-board version metadata', async () => {
    const { html, csp, headers, board } = photoFixture(2)
    expect(await readGenuiPageResponse(new Response(html, { headers }), true)).toEqual({ html, csp, boardVersion: 2, remoteImages: true, imageBoardJson: board })
  })
  it('rejects opted-in pages without explicit permission', async () => {
    const { html, headers } = photoFixture()
    await expect(readGenuiPageResponse(new Response(html, { headers }))).rejects.toThrow()
  })
  it.each([
    (h: string) => h.replace(' data-remote-images="1"', ''),
    (h: string) => h.replace('data-remote-images="1"', 'data-remote-images="true"'),
    (h: string) => h.replace('img-src https:', 'img-src https: http:'),
    (h: string) => h.replace('connect-src &#x27;none&#x27;', 'connect-src https:'),
    (h: string) => h.replace('(()=>{})()', '(()=>{alert(1)})()'),
    (h: string) => h.replace('"state":{}', '"state":{"ticks":[true]}')
  ])('rejects tampered edited photo page', async mutate => {
    const { html, headers } = photoFixture(2)
    await expect(readGenuiPageResponse(new Response(mutate(html), { headers }), true)).rejects.toThrow()
  })
  it('rejects header-only photo mode', async () => {
    const { html, headers } = fixture()
    headers.set('content-security-policy', headers.get('content-security-policy')!.replace("img-src 'none'", 'img-src https:'))
    await expect(readGenuiPageResponse(new Response(html, { headers }), true)).rejects.toThrow()
  })
  it('rejects nonboolean permission', async () => {
    const { html, headers } = photoFixture()
    await expect(readGenuiPageResponse(new Response(html, { headers }), 'true' as unknown as boolean)).rejects.toThrow()
  })
})
