#!/usr/bin/env node
/**
 * Uses the website demo (`pnpm build:demo`, out/demo) in Chromium by keyboard
 * alone, and fails when a screen reader would hear too much or too little, or
 * when an action leaves the keyboard nowhere. axe reads names and roles in
 * markup (test/accessibilitySetup.ts); this covers what only happens once
 * something is pressed. CI runs it on every PR.
 *
 *   pnpm build:demo && node scripts/demo-keyboard.mjs
 *
 * What it counts as heard is each change inside a live region: what the page
 * offers a screen reader, not the words one speaks. NVDA, JAWS, Narrator and
 * VoiceOver still have to be tried by ear. CHROMIUM_PATH points at another
 * Chromium than Playwright's own.
 */
import { chromium } from 'playwright'
import { serveDemo } from './demo-server.mjs'

const demo = await serveDemo()
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
const page = await browser.newPage({ viewport: { width: 1280, height: 820 } })
const problems = []
page.on('pageerror', e => problems.push(`page error: ${e.message}`))

let step = 0
async function check(name, run) {
  step++
  try {
    await run()
    console.log(`ok ${step} ${name}`)
  } catch (e) {
    problems.push(`${name}: ${e.message.split('\n')[0]}`)
    console.log(`not ok ${step} ${name}: ${e.message.split('\n')[0]}`)
  }
}
const expect = (ok, why) => {
  if (!ok) throw new Error(why)
}
const press = async (key, times = 1) => {
  for (let i = 0; i < times; i++) await page.keyboard.press(key)
  await page.waitForTimeout(150)
}
/** The element with the keyboard, as "tag: its name"; "nowhere" when that's the page itself. */
const focus = () =>
  page.evaluate(() => {
    const el = document.activeElement
    if (!el || el === document.body) return 'nowhere'
    const by = el.getAttribute('aria-labelledby')
    const name = el.getAttribute('aria-label') ?? (by ? document.getElementById(by)?.textContent : null) ?? el.getAttribute('placeholder') ?? el.textContent
    return `${el.tagName.toLowerCase()}: ${name?.trim().slice(0, 80)}`
  })
/** What the live regions took in since the last call. */
const heard = () => page.evaluate(() => window.__heard.splice(0))

await page.addInitScript(() => {
  window.__heard = []
  const region = node => {
    for (let el = node.nodeType === 1 ? node : node.parentElement; el; el = el.parentElement) {
      if (el.getAttribute('aria-hidden') === 'true') return null
      const live = el.getAttribute('aria-live')
      if (live) return live === 'off' ? null : el
      if (['alert', 'status', 'log'].includes(el.getAttribute('role'))) return el
      if (el.getAttribute('role') === 'timer') return null
    }
    return null
  }
  new MutationObserver(changes => {
    for (const change of changes)
      for (const node of change.type === 'characterData' ? [change.target] : change.addedNodes) {
        const words = node.textContent?.trim()
        if (words && region(node)) window.__heard.push(words)
      }
  }).observe(document, { subtree: true, childList: true, characterData: true })
})
await page.goto(demo.url)
await page.getByText('Good morning! Three things').first().waitFor()
const box = page.locator('textarea').first()
const ask = list => page.evaluate(requests => window.conduitDemoAsks.set(requests), list)
const chat = 'demo-hermes-botchat'

await check('a streamed reply is heard once, without its tools’ details, and leaves the draft the keyboard', async () => {
  await box.focus()
  await page.waitForTimeout(500)
  await heard()
  await page.keyboard.type('Plan a day trip for Saturday')
  await press('Enter')
  await page.keyboard.type('and a')
  await page.getByText('Want me to put it in your calendar').first().waitFor({ timeout: 25000 })
  await page.waitForTimeout(1500)
  const all = await heard()
  const replies = all.filter(words => words.includes('Want me to put it in your calendar'))
  expect(replies.length === 1, `the reply was offered ${replies.length} times: ${JSON.stringify(all).slice(0, 400)}`)
  expect(all.length <= 4, `${all.length} announcements for one short reply: ${JSON.stringify(all).slice(0, 400)}`)
  expect(!all.some(words => /"query"|Input|Output/.test(words)), `a tool's raw details were announced: ${JSON.stringify(all).slice(0, 400)}`)
  expect((await focus()).startsWith('textarea') && (await box.inputValue()) === 'and a', `the draft lost the keyboard or its words: ${await focus()}`)
  await box.fill('')
})

await check('an approval says itself once, and answering it gives the keyboard back', async () => {
  await box.focus()
  await heard()
  await ask([{ id: 'a1', method: 'approval', sessionId: chat, receivedAt: Date.now(), params: { description: 'Delete the old logs', command: 'rm -r logs' } }])
  await page.locator('.ask').waitFor()
  await page.waitForTimeout(300)
  const said = await heard()
  expect(said.filter(words => words.includes('Delete the old logs')).length === 1, `heard ${JSON.stringify(said)}`)
  expect(!said.some(words => words.includes('rm -r logs')), 'the command itself was announced')
  await press('Tab')
  expect((await focus()) === 'button: Allow once', `the first stop is ${await focus()}`)
  await page.evaluate(() => window.conduitDemoAsks.refuse(true))
  await press('Enter')
  await page.locator('.ask-error').waitFor()
  expect((await heard()).some(words => words.includes('already answered')), 'the refusal was not announced')
  expect((await focus()) === 'button: Allow once', `after a refusal the keyboard is on ${await focus()}`)
  await page.evaluate(() => window.conduitDemoAsks.refuse(false))
  await press('Enter')
  await page.locator('.ask').waitFor({ state: 'detached' })
  await page.waitForTimeout(100)
  expect((await focus()).startsWith('textarea'), `after the answer the keyboard is on ${await focus()}`)
})

await check('a card that comes in while a message is being written leaves the keyboard in it', async () => {
  await box.focus()
  await page.keyboard.type('half a sentence')
  await ask([{ id: 'a2', method: 'approval', sessionId: chat, receivedAt: Date.now(), params: { description: 'Push the branch', command: 'git push' } }])
  await page.locator('.ask').waitFor()
  await page.waitForTimeout(300)
  expect((await heard()).some(words => words.includes('Push the branch')), 'the card was not announced')
  expect((await focus()).startsWith('textarea'), `the keyboard went to ${await focus()}`)
  await ask([])
  await box.fill('')
})

await check('moving to another bot reads none of its history aloud', async () => {
  await page.locator('.bot-side-bot', { hasText: 'Atlas' }).first().focus()
  await heard()
  await press('Enter')
  await page.getByText('four shops every morning').last().waitFor()
  await page.waitForTimeout(800)
  const said = await heard()
  expect(!said.some(words => /Northline|four shops/.test(words)), `heard ${JSON.stringify(said).slice(0, 300)}`)
  expect((await focus()) === 'textarea: Message Atlas…', `the keyboard is on ${await focus()}`)
})

await browser.close()
demo.close()
if (problems.length) {
  console.error(`\nThe keyboard check found ${problems.length} problem(s):\n${problems.map(p => `- ${p}`).join('\n')}`)
  process.exit(1)
}
console.log('\nThe demo works by keyboard.')
