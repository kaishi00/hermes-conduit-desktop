import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vitest'
import { voicePromptText } from '../src/renderer/src/state/voice'

// The renderer's component, checked by tsconfig.web.json.
const transcript = '../src/renderer/src/components/Transcript.tsx'
let UserWords: unknown
beforeAll(async () => {
  ;({ UserWords } = (await import(/* @vite-ignore */ transcript)) as { UserWords: unknown })
})
const draw = (words: string) => renderToStaticMarkup(createElement(UserWords as never, { words }))

describe('your message in its bubble (araidai, 2026-11-30)', () => {
  it('draws its Markdown, as the phone does', () => {
    const html = draw('Inline `Testing` and **bold**\n\n```\nHello there again.\n```')
    expect(html).toContain('class="bubble md-bubble"')
    expect(html).toContain('<code>Testing</code>')
    expect(html).toContain('<strong>bold</strong>')
    expect(html).toContain('<pre>')
    expect(html).not.toContain('`Testing`')
  })
  it('keeps a voice message plain, as it was said', () => {
    const html = draw(voicePromptText(14, 'Call **Dana** about Friday'))
    expect(html).toContain('voice-bubble')
    expect(html).not.toContain('md-bubble')
    expect(html).toContain('Call **Dana** about Friday')
  })
  it('draws nothing for blank words', () => {
    expect(draw('  ')).toBe('')
  })
})
