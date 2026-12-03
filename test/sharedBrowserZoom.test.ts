import { describe, expect, it } from 'vitest'
import { FIT_FLOOR, fitZoom, keptBrowser, keptZoom, zoomStep, zoomTo } from '../src/shared/sharedBrowser'
import { zoomChip } from '../src/renderer/src/state/sharedBrowser'

describe('Fit Width (desktop issue 1154)', () => {
  it('scales a narrow page area down so a 1024-wide page and its scrollbar fit, rounded down', () => {
    expect(fitZoom(624)).toBe(0.6)
    expect(fitZoom(800)).toBe(0.76)
    expect(fitZoom(1024)).toBe(0.98)
    expect(800 / fitZoom(800)).toBeGreaterThanOrEqual(1024 + 16)
  })

  it('leaves a wide page area at its own size, and never goes below half', () => {
    expect(fitZoom(1040)).toBe(1)
    expect(fitZoom(1600)).toBe(1)
    expect(fitZoom(300)).toBe(FIT_FLOOR)
    expect(fitZoom(0)).toBe(1)
    expect(fitZoom(Number.NaN)).toBe(1)
  })
})

describe('the page size menu and keys', () => {
  it('steps through a browser’s sizes from wherever it is, held at the ends', () => {
    expect(zoomStep(0.6, 'in')).toBe(0.67)
    expect(zoomStep(0.6, 'out')).toBe(0.5)
    expect(zoomStep(1, 'in')).toBe(1.1)
    expect(zoomStep(1, 'out')).toBe(0.9)
    expect(zoomStep(3, 'in')).toBe(3)
    expect(zoomStep(0.25, 'out')).toBe(0.25)
  })

  it('picks Fit Width (none), 100%, or the next size from what is drawn now', () => {
    expect(zoomTo('fit', { fit: false, factor: 1.25 })).toBeUndefined()
    expect(zoomTo('actual', { fit: true, factor: 0.6 })).toBe(1)
    expect(zoomTo('in', { fit: true, factor: 0.6 })).toBe(0.67)
    expect(zoomTo('out', { fit: false, factor: 1 })).toBe(0.9)
  })

  it('keeps a picked size between runs, and only one of its sizes', () => {
    const tabs = [{ url: 'https://example.com/', title: 'Example' }]
    expect(keptBrowser({ tabs, active: 0, zoom: 1.25 })).toEqual({ tabs, active: 0, zoom: 1.25 })
    expect(keptBrowser({ tabs, active: 0 })).toEqual({ tabs, active: 0 })
    // With no tab left to keep, the size still is.
    expect(keptBrowser({ tabs: [], active: 0, zoom: 1.25 })).toEqual({ tabs: [], active: 0, zoom: 1.25 })
    expect(keptBrowser({ tabs: [], active: 0 })).toBeNull()
    expect(keptZoom(1.234)).toBeUndefined()
    expect(keptZoom('1')).toBeUndefined()
  })
})

describe('the page size chip', () => {
  it('says the fitted size while Fit Width scales the page, and the picked size otherwise', () => {
    expect(zoomChip({ zoom: { fit: true, factor: 0.61 } })).toBe('Fit 61%')
    expect(zoomChip({ zoom: { fit: false, factor: 1.25 } })).toBe('125%')
    expect(zoomChip({ zoom: { fit: false, factor: 1 } })).toBe('100%')
  })

  it('is gone while Fit Width draws pages at their own size', () => {
    expect(zoomChip({ zoom: { fit: true, factor: 1 } })).toBeNull()
    expect(zoomChip({})).toBeNull()
    expect(zoomChip(null)).toBeNull()
  })
})
