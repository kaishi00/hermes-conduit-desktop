import { describe, expect, it } from 'vitest'
import { cutFileUrl } from '../src/shared/studio'

describe('Studio beside a bot’s chat', () => {
  it('plays the Working Cut from Studio’s own server, with the production’s key', () => {
    const v = { files: 'http://127.0.0.1:4810/p/prod1/file?k=abc' }
    expect(cutFileUrl(v, { file: 'C:\\Videos\\Opening\\.conduit-studio\\cuts\\working 1.mp4', items: [], missing: [], at: 0 })).toBe('http://127.0.0.1:4810/p/prod1/file/cuts/working%201.mp4?k=abc')
    expect(cutFileUrl(v, { items: [], missing: [], at: 0 })).toBeNull()
    expect(cutFileUrl(v, { file: '/elsewhere/cut.mp4', items: [], missing: [], at: 0 })).toBeNull()
  })
})
