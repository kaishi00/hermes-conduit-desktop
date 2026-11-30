// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { accessibilityViolations } from './axe'

const rules = async (html: string) => {
  const host = document.createElement('div')
  host.innerHTML = html
  return (await accessibilityViolations(host)).map(line => line.split(':')[0])
}

describe("the accessibility check every renderer test's drawing gets (test/accessibilitySetup.ts)", () => {
  it('finds a control with no name, a field with no label and a picture with no text', async () => {
    expect(await rules('<button><svg aria-hidden="true"></svg></button>')).toEqual(['button-name'])
    expect(await rules('<textarea></textarea>')).toEqual(['label'])
    expect(await rules('<img src="a.png">')).toEqual(['image-alt'])
  })

  it('finds a control inside a control, and a menu or tab list holding more than its items', async () => {
    expect(await rules('<button>Open <button>Copy</button></button>')).toContain('nested-interactive')
    expect(await rules('<div role="menu"><input aria-label="Search"><button role="menuitem">Rename</button></div>')).toEqual(['aria-required-children'])
    expect(await rules('<div role="tablist" aria-label="Tabs"><button role="tab" aria-selected="true">A</button><button aria-label="New Tab">+</button></div>')).toEqual([
      'aria-required-children'
    ])
  })

  it("passes what the app draws instead, and leaves out the rules that need a laid-out page", async () => {
    expect(await rules('<div><input aria-label="Search"><div role="menu"><button role="menuitem">Rename</button></div></div>')).toEqual([])
    expect(await rules('<div><div role="tablist" aria-label="Tabs"><button role="tab" aria-selected="true">A</button></div><button aria-label="New Tab">+</button></div>')).toEqual([])
    // Contrast needs colours laid out, which happy-dom doesn't do.
    expect(await rules('<p style="color:#eee;background:#fff">faint</p>')).toEqual([])
  })
})
