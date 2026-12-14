import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const renderer = join(__dirname, '../src/renderer/src')

function files(dir: string, ext: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return files(path, ext)
    return path.endsWith(ext) ? [path] : []
  })
}

const css = files(renderer, '.css')
  .map(path => readFileSync(path, 'utf8'))
  .join('\n')
const defined = new Set([...css.matchAll(/\.([A-Za-z_][\w-]*)/g)].map(match => match[1]))

function rule(selector: string): string {
  const at = css.indexOf(`\n${selector} {`)
  expect(at, selector).toBeGreaterThan(-1)
  return css.slice(at, css.indexOf('}', at))
}

describe('buttons draw in the app’s styles', () => {
  // Inbox, its feeds and Live Pages once used iconbtn and btn, which no stylesheet defined, so Chromium drew grey boxes.
  it('gives every button with a written class list at least one class a stylesheet defines', () => {
    const bare: string[] = []
    for (const path of files(renderer, '.tsx')) {
      const source = readFileSync(path, 'utf8')
      for (const match of source.matchAll(/<button\b[^>]*?\sclassName="([^"]+)"/gs)) {
        const classes = match[1].split(/\s+/).filter(Boolean)
        if (!classes.some(name => defined.has(name))) bare.push(`${path.slice(renderer.length + 1)}: ${match[1]}`)
      }
    }
    expect(bare).toEqual([])
  })

  it('makes a filled button the size of the pill beside it, so a Save matches its Cancel', () => {
    const primary = rule('.primary')
    const secondary = rule('.secondary')
    for (const property of ['height', 'padding', 'border-radius', 'font-size']) {
      const value = (block: string) => block.match(new RegExp(`\\n\\s*${property}:\\s*([^;]+);`))?.[1]
      expect(value(primary), property).toBe(value(secondary))
    }
  })

  it('dims a disabled round or pill button', () => {
    expect(rule('.round:disabled')).toContain('opacity: 0.5')
    expect(rule('.secondary:disabled')).toContain('opacity: 0.5')
  })
})
