// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { settle } from './hookHarness'
import { setPictureHost } from '../src/renderer/src/state/gatewayPictures'

const http = vi.fn()
vi.mock('../src/renderer/src/gateway', () => ({
  gateway: { http: (...args: unknown[]) => http(...args) },
  GatewayError: class extends Error {}
}))

let made = 0

beforeEach(() => {
  http.mockReset()
  http.mockResolvedValue({ text: '<p>page</p>' })
  made = 0
  setPictureHost(`https://refresh-${Math.random()}`)
  ;(window as unknown as { conduit: unknown }).conduit = {
    pageUrl: async () => `conduit-page://page-${++made}/`,
    pageServed: async () => true
  }
})

describe('Artifacts Refresh redraws pages already on screen (desktop#903)', () => {
  it('asks for a reply page’s address again, so the frame is not the old one', async () => {
    const path = '../src/renderer/src/components/PagePreview'
    const { ReplyPage, forgetPageCache } = (await import(/* @vite-ignore */ path)) as {
      ReplyPage: unknown
      forgetPageCache: () => void
    }
    const host = document.createElement('div')
    const root = createRoot(host)
    act(() => root.render(createElement(ReplyPage as never, { html: '<p>reply</p>', ready: true })))
    await settle()
    expect(made).toBe(1)
    act(() => forgetPageCache())
    await settle()
    expect(made).toBe(2)
    act(() => root.unmount())
  })

  it('reads a file-backed page again after Refresh', async () => {
    const path = '../src/renderer/src/components/PagePreview'
    const { PagePreview, forgetPageCache } = (await import(/* @vite-ignore */ path)) as {
      PagePreview: unknown
      forgetPageCache: () => void
    }
    const host = document.createElement('div')
    const root = createRoot(host)
    act(() => root.render(createElement(PagePreview as never, { path: '/r/report.html', name: 'report.html', fallback: null })))
    await settle()
    expect(http).toHaveBeenCalledTimes(1)
    act(() => forgetPageCache())
    await settle()
    expect(http).toHaveBeenCalledTimes(2)
    act(() => root.unmount())
  })
})
