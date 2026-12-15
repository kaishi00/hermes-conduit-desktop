#!/usr/bin/env node
/**
 * Clicks through the website demo (`pnpm build:demo`, out/demo) in Chromium:
 * the bots draw, a typed message gets its streamed reply and card, and the
 * task board, Pulse, Artifacts, Settings and a call each open, with no error
 * on the page. CI runs it on every PR, so a change that breaks the demo
 * fails there and not on hermesconduit.app.
 *
 *   pnpm build:demo && node scripts/demo-smoke.mjs [--shots dir]
 *
 * CHROMIUM_PATH points at another Chromium than Playwright's own.
 */
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join, resolve, sep } from 'node:path'
import { chromium } from 'playwright'

const root = resolve(import.meta.dirname, '../out/demo')
const shotsAt = process.argv.indexOf('--shots')
const shots = shotsAt > 0 ? resolve(process.argv[shotsAt + 1]) : null
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json', '.wasm': 'application/wasm' }

const server = createServer(async (req, res) => {
  try {
    // A malformed escape (/%zz) throws here, and answers 404 like any other bad path.
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^([/\\])+/, '')
    const file = resolve(root, path || 'index.html')
    if (!file.startsWith(root + sep)) throw new Error('outside the build')
    const body = await readFile(file)
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' })
    res.end(body)
  } catch {
    res.writeHead(404)
    res.end()
  }
})
await new Promise(done => server.listen(0, '127.0.0.1', done))
const url = `http://127.0.0.1:${server.address().port}/`

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
const page = await browser.newPage({ viewport: { width: 1280, height: 820 } })
const problems = []
page.on('pageerror', e => problems.push(`page error: ${e.message}`))
page.on('console', m => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && problems.push(`console error: ${m.text()}`))
page.on('response', r => r.status() >= 400 && problems.push(`${r.status()} for ${r.url()}`))

let step = 0
async function check(name, run, shotPage = page) {
  step++
  try {
    await run()
    console.log(`ok ${step} ${name}`)
  } catch (e) {
    problems.push(`${name}: ${e.message.split('\n')[0]}`)
    console.log(`not ok ${step} ${name}`)
  }
  if (shots) await shotPage.screenshot({ path: join(shots, `${String(step).padStart(2, '0')}.png`) })
}
const see = (text, timeout = 8000) => page.getByText(text, { exact: false }).first().waitFor({ timeout })
const rail = name => page.locator(`nav button[aria-label^="${name}"]`).first().click()

if (shots) await import('node:fs/promises').then(fs => fs.mkdir(shots, { recursive: true }))
await page.goto(url)

await check('the bots and the Bot Chat draw', async () => {
  for (const bot of ['Hermes', 'Atlas', 'Forge', 'Juniper']) await see(bot)
  await see('Good morning! Three things')
})
await check('a typed message streams its reply and card', async () => {
  await page.locator('textarea').first().click()
  await page.keyboard.type('Plan a day trip for Saturday')
  await page.keyboard.press('Enter')
  await see('Saturday by the coast', 15000)
  await see('Want me to put it in your calendar', 15000)
})
await check('the chat list opens a chat with its card', async () => {
  await rail('Chats')
  await page.getByText('Compare e-bikes', { exact: false }).first().click()
  await see('Three commuters for a hilly 12 km')
})
await check('the task board draws its lanes', async () => {
  await rail('Tasks')
  await see('Draft the Q3 newsletter')
  await see('Renew car insurance')
})
await check('Pulse shows its cards', async () => {
  await rail('Pulse')
  await see('Tables for two at 20:30')
})
await check('Artifacts lists the shared links', async () => {
  await rail('Artifacts')
  await see('Lisbon tram 28 guide')
})
await check('Settings opens', async () => {
  await rail('Settings')
  await see('Connection')
})
await check('a call hears the made-up caller and answers', async () => {
  await rail('Bots')
  await page.locator('button[aria-label^="Voice call"]').first().click()
  await see("What's on my calendar this afternoon?", 15000)
  await see('Two things this afternoon', 15000)
})

// Keep the regression data out of the public demo. Feed fixture session-list
// responses through the demo bridge so the app still classifies and draws them.
const layout = await browser.newPage({ viewport: { width: 1280, height: 820 } })
layout.on('pageerror', e => problems.push(`narrow chat rows: ${e.message}`))
const owner = 'operations-and-cross-team-coordination-and-service-reliability'
const deskRows = [
  { id: 'desk-layout-dds', title: 'Desk agent session', source: 'api_server', marker: 'DDS' },
  { id: 'desk-conv-layout-ddc', title: 'Desk assigned conversation', source: 'api_server', marker: 'DDC' }
]
await layout.addInitScript(({ owner, deskRows }) => {
  Object.defineProperty(window, 'conduit', {
    configurable: true,
    set(bridge) {
      const http = bridge.httpOutcome
      bridge.httpOutcome = async (method, path, body) => {
        const result = await http(method, path, body)
        if (method === 'GET' && path.startsWith('/api/profiles/sessions?') && result.ok && result.result.sessions.length) {
          const { sessions, total } = result.result
          return {
            ...result,
            result: {
              ...result.result,
              sessions: [...deskRows.map(({ id, title, source }) => ({
                ...sessions[0], id, title, source, profile: owner, pinned: false
              })), ...sessions],
              total: total + deskRows.length
            }
          }
        }
        return result
      }
      Object.defineProperty(window, 'conduit', { value: bridge, writable: true, configurable: true })
    }
  })
}, { owner, deskRows })
await layout.goto(url)
await layout.locator('nav button[aria-label^="Chats"]').first().click()
// Hover swaps the timestamp for the row menu; test the normal resting row.
await layout.mouse.move(0, 0)
for (const width of [240, 260]) {
  await check(`chat titles, source markers and times fit ${width}px rows`, async () => {
    for (const { title, marker } of [...deskRows, { title: 'Compare e-bikes under $2,000' }]) {
      const row = layout.locator('.row').filter({ has: layout.locator('.row-title', { hasText: title }) })
      await row.waitFor({ timeout: 8000 })
      const sizes = await row.evaluate((button, width) => {
        button.parentElement.style.width = `${width}px`
        const top = button.querySelector('.row-top').getBoundingClientRect()
        const title = button.querySelector('.row-title').getBoundingClientRect()
        const badge = button.querySelector('.row-source')
        const time = button.querySelector('.row-time')
        // Measure the marker glyphs even if the badge text would be clipped.
        let markerFits = null
        if (badge) {
          const firstText = document.createTreeWalker(badge, NodeFilter.SHOW_TEXT).nextNode()
          const marker = document.createRange()
          marker.setStart(firstText, 0)
          marker.setEnd(firstText, 3)
          markerFits = marker.getBoundingClientRect().right <= badge.getBoundingClientRect().right
        }
        const timeBox = time.getBoundingClientRect()
        return {
          width: button.getBoundingClientRect().width,
          titleWidth: title.width,
          markerFits,
          timeFits: timeBox.right <= top.right && timeBox.width > 0 && getComputedStyle(time).visibility === 'visible',
          timeText: time.textContent,
          badge: badge?.textContent ?? null
        }
      }, width)
      assert.equal(sizes.width, width)
      assert.ok(sizes.titleWidth >= 24 && sizes.timeFits && sizes.timeText, `${title}: ${JSON.stringify(sizes)}`)
      if (marker) {
        assert.ok(sizes.markerFits, `${marker} was clipped`)
        assert.equal(sizes.badge, `${marker} · ${owner}`)
        assert.match(await row.ariaSnapshot(), new RegExp(`${marker} · ${owner}`))
      } else {
        assert.equal(sizes.badge, null)
      }
    }
  }, layout)
}
await layout.close()

await browser.close()
server.close()
if (problems.length) {
  console.error(`\nThe demo has ${problems.length} problem(s):\n${problems.map(p => `- ${p}`).join('\n')}`)
  process.exit(1)
}
console.log('\nThe demo works.')
