// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { settle } from './hookHarness'

const render = vi.fn()
const initialize = vi.fn()
vi.mock('mermaid', () => ({ default: { render: (...args: unknown[]) => render(...args), initialize: (...args: unknown[]) => initialize(...args) } }))

const path = '../src/renderer/src/components/Markdown'
const diagramPath = '../src/renderer/src/components/MermaidDiagram'
const draw = async (text: string) => {
  const { Markdown } = (await import(/* @vite-ignore */ path)) as { Markdown: unknown }
  const host = document.createElement('div')
  const root = createRoot(host)
  act(() => root.render(createElement(Markdown as never, { text } as never)))
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, 300))
  })
  await settle()
  return { host, unmount: () => act(() => root.unmount()) }
}

beforeEach(() => {
  render.mockReset()
  initialize.mockReset()
})

describe('a Mermaid block in Markdown (desktop issue 1043)', () => {
  it('draws as its diagram, strictly, where the code block was', async () => {
    render.mockResolvedValue({ svg: '<svg data-drawn="yes"></svg>' })
    const { host, unmount } = await draw('Plan:\n\n```mermaid\ngraph TD\n  A --> B\n```\n')
    expect(render).toHaveBeenCalledTimes(1)
    expect(render.mock.calls[0]![1]).toBe('graph TD\n  A --> B')
    expect(initialize.mock.calls[0]![0]).toMatchObject({ securityLevel: 'strict', startOnLoad: false })
    expect(host.querySelector('.mermaid-diagram svg[data-drawn="yes"]')).toBeTruthy()
    expect(host.querySelector('.code-block')).toBeNull()
    unmount()
  })

  it("keeps the source, with a line saying so, when Mermaid can't draw it", async () => {
    render.mockRejectedValue(new Error('Parse error'))
    const { host, unmount } = await draw('```mermaid\ngraph TD\n  A -->\n```\n')
    expect(host.querySelector('.mermaid-diagram')).toBeNull()
    expect(host.querySelector('.code-block pre')?.textContent).toContain('A -->')
    expect(host.textContent).toContain("Couldn't draw this diagram.")
    unmount()
  })

  it('leaves every other code block a code block', async () => {
    const { host, unmount } = await draw('```js\nconst a = 1\n```\n')
    expect(render).not.toHaveBeenCalled()
    expect(host.querySelector('.code-block')).toBeTruthy()
    unmount()
  })

  it('shows a diagram drawn before from the first frame, without drawing it again', async () => {
    render.mockResolvedValue({ svg: '<svg data-drawn="again"></svg>' })
    const text = '```mermaid\ngraph LR\n  X --> Y\n```\n'
    const first = await draw(text)
    first.unmount()
    expect(render).toHaveBeenCalledTimes(1)
    const { Markdown } = (await import(/* @vite-ignore */ path)) as { Markdown: unknown }
    const host = document.createElement('div')
    const root = createRoot(host)
    act(() => root.render(createElement(Markdown as never, { text } as never)))
    expect(host.querySelector('.mermaid-diagram svg[data-drawn="again"]')).toBeTruthy()
    expect(render).toHaveBeenCalledTimes(1)
    act(() => root.unmount())
  })

  it('draws one diagram at a time, so a look change never lands inside another draw', async () => {
    const { drawMermaid } = (await import(/* @vite-ignore */ diagramPath)) as {
      drawMermaid: (source: string, light: boolean) => Promise<string>
    }
    const order: string[] = []
    let finish: (() => void) | null = null
    initialize.mockImplementation((config: { theme: string }) => order.push(`init ${config.theme}`))
    render.mockImplementation((_id: string, source: string) => {
      order.push(`render ${source}`)
      return source === 'graph TD\n  L1'
        ? new Promise(resolve => (finish = () => resolve({ svg: '<svg/>' })))
        : Promise.resolve({ svg: '<svg/>' })
    })
    const light = drawMermaid('graph TD\n  L1', true)
    const dark = drawMermaid('graph TD\n  D1', false)
    await settle()
    expect(order.filter(o => o.startsWith('render'))).toEqual(['render graph TD\n  L1'])
    finish!()
    await Promise.all([light, dark])
    const tail = order.slice(order.indexOf('render graph TD\n  L1'))
    expect(tail).toEqual(['render graph TD\n  L1', 'init dark', 'render graph TD\n  D1'])
  })
})
