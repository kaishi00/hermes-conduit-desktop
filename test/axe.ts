/**
 * axe-core's accessibility rules, run on what a test drew (happy-dom).
 * `expectAccessible(host)` fails with each rule broken and the elements
 * that break it: a button or link with no name, a field with no label, an
 * image with no alt, a role without the children or attributes it needs,
 * an aria- attribute with a wrong value, a duplicate id. Rules that need
 * a laid-out page (contrast, target size) or a whole document (landmarks,
 * page title, one h1) are left out: happy-dom draws no layout, and a test
 * draws one part of the window.
 */
import axe from 'axe-core'
import { act } from 'react'
import { expect } from 'vitest'

const OFF = [
  // Need layout, which happy-dom doesn't do.
  'color-contrast',
  'color-contrast-enhanced',
  'target-size',
  'scrollable-region-focusable',
  // Whole-page rules: a test draws one component, not the window.
  'region',
  'bypass',
  'document-title',
  'html-has-lang',
  'landmark-one-main',
  'page-has-heading-one',
  'landmark-unique',
  'landmark-no-duplicate-banner',
  'landmark-no-duplicate-contentinfo',
  'landmark-no-duplicate-main',
  'landmark-complementary-is-top-level',
  'landmark-banner-is-top-level',
  'landmark-contentinfo-is-top-level',
  'landmark-main-is-top-level',
  'heading-order'
]

const options: axe.RunOptions = {
  runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] },
  rules: Object.fromEntries(OFF.map(id => [id, { enabled: false }])),
  resultTypes: ['violations']
}

/** The rules `host` breaks, as "rule: what it asks — <element>" lines. */
export async function accessibilityViolations(host: Element): Promise<string[]> {
  const detached = !host.isConnected
  if (detached) document.body.appendChild(host)
  let results: axe.AxeResults
  try {
    results = await axe.run(host, options)
  } finally {
    if (detached) host.remove()
  }
  return results.violations.flatMap(v => v.nodes.map(n => `${v.id}: ${v.help} — ${n.html.slice(0, 160)} (${n.failureSummary?.replace(/\s+/g, " ").trim()})`))
}

/** Fails the test with every axe rule `host` breaks. */
export async function expectAccessible(host: Element): Promise<void> {
  let found: string[] = []
  await act(async () => {
    found = await accessibilityViolations(host)
  })
  expect(found).toEqual([])
}
