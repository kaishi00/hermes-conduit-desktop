import { describe, expect, it } from 'vitest'
import { dashboardWindowFor, dashboardWindowHash, dashboardWindowHost } from '../src/shared/dashboardWindows'

describe('dashboard windows', () => {
  it('names its Hermes in the page hash, and reads it back', () => {
    const url = 'https://hermes.example:9119/sub?x=1'
    expect(dashboardWindowHost(dashboardWindowHash(url))).toBe(url)
    expect(dashboardWindowHost('#chat=%7B%7D')).toBeNull()
    expect(dashboardWindowHost('#dashboard=javascript%3Aalert(1)')).toBeNull()
    expect(dashboardWindowHost('#dashboard=%E0%A4%A')).toBeNull()
    expect(dashboardWindowHost('')).toBeNull()
  })

  it('opens the main window for the one on screen, brings back one it has, and opens only saved ones', () => {
    const at = { shown: 'https://a.example', open: ['https://b.example'], saved: ['https://a.example', 'https://b.example', 'https://c.example'] }
    expect(dashboardWindowFor('https://a.example', at)).toBe('main')
    expect(dashboardWindowFor('https://b.example', at)).toBe('existing')
    expect(dashboardWindowFor('https://c.example', at)).toBe('new')
    expect(dashboardWindowFor('https://d.example', at)).toBeNull()
  })
})
