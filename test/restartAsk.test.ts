// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'

;(window as unknown as { conduit: unknown }).conduit = {}

describe('/restart asks to restart the gateway (hermes-conduit issue 4292)', () => {
  const A = 'https://a.example'

  it('hands the ask to the page that can show it, and stops handing it once that page goes', async () => {
    const { askRestart, onRestartAsked } = await import('../src/renderer/src/state/hostActions')
    const asked: string[] = []
    const stop = onRestartAsked(host => asked.push(host))
    askRestart(A)
    stop()
    askRestart(A)
    expect(asked).toEqual([A])
  })

  it('asks while nothing runs, and asks nothing while a restart is already under way', async () => {
    vi.useFakeTimers()
    try {
      const { startRestart, hostBusy } = await import('../src/renderer/src/state/hostActions')
      const path = '../src/renderer/src/components/HostActions'
      const { confirmGatewayRestart } = (await import(/* @vite-ignore */ path)) as {
        confirmGatewayRestart: (host: string, confirm: (text: string, options: { confirm?: string }) => Promise<boolean>) => Promise<void>
      }
      const confirm = vi.fn(async () => false)
      await confirmGatewayRestart(A, confirm)
      expect(confirm).toHaveBeenCalledTimes(1)

      // A restart whose gateway never comes back: still under way.
      const request = async (method: 'GET' | 'POST', path: string) => {
        if (method === 'POST') return {}
        if (path === '/api/status') return { gateway_running: false }
        return { running: true, lines: ['Draining'] }
      }
      void startRestart(A, request, () => A)
      await vi.advanceTimersByTimeAsync(1600)
      expect(hostBusy(A)).toBe(true)
      await confirmGatewayRestart(A, confirm)
      expect(confirm).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })
})
