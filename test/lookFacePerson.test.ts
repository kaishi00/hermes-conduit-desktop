import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

describe('LookFace', () => {
  it('is a person (round) only when told so; an agent\'s look is a squircle like a bot', async () => {
    const path = '../src/renderer/src/components/BotsHome.tsx'
    const { LookFace } = (await import(/* @vite-ignore */ path)) as { LookFace: unknown }
    const render = (props: object) => renderToStaticMarkup(createElement(LookFace as never, { name: 'Ana', size: 30, ...props } as never))
    expect(render({ person: true })).toContain('bot-avatar look-face person')
    expect(render({})).toContain('bot-avatar look-face')
    expect(render({})).not.toContain('person')
  })
})
