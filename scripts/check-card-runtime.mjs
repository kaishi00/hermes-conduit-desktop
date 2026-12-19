#!/usr/bin/env node
/**
 * Fails when Conduit for desktop's copy of the card runtime differs from the plugin's. An interactive card's code
 * runs in hermes-conduit-notifier's cards/runtime.js on every Conduit (main/cardRuntime.ts here); this app ships a
 * byte-for-byte copy, src/shared/cards/runtime.js, compared here with the plugin's main. Change the runtime in the
 * plugin first, merge it, then copy it here. If GitHub can't be reached the check warns and passes, so an outage
 * doesn't block every PR; a file missing on the plugin's main fails.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const PLUGIN_RAW = 'https://raw.githubusercontent.com/kaishi00/hermes-conduit-notifier/main/cards/runtime.js'
export const COPY = 'src/shared/cards/runtime.js'

/** null when they match, else what to report. */
export function compare(local, plugin) {
  if (local.equals(plugin)) return null
  return `${COPY} differs from hermes-conduit-notifier main (cards/runtime.js). Copy the plugin's file byte for byte; change the runtime in the plugin first.`
}

async function fetchRuntime(attempts = 3) {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(PLUGIN_RAW, { signal: AbortSignal.timeout(15000) })
      if (response.status === 404) return { missing: true }
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return { body: Buffer.from(await response.arrayBuffer()) }
    } catch (error) {
      if (attempt === attempts - 1) return { unreachable: error }
      await new Promise(resolve => setTimeout(resolve, 2 ** attempt * 1000))
    }
  }
}

async function main() {
  const local = readFileSync(COPY)
  const plugin = await fetchRuntime()
  if (plugin.missing) {
    console.error(`::error::cards/runtime.js isn't on hermes-conduit-notifier main.`)
    process.exit(1)
  }
  if (plugin.unreachable) {
    console.warn(`::warning::Couldn't reach hermes-conduit-notifier main (${plugin.unreachable}); the card runtime copy isn't checked.`)
    return
  }
  const problem = compare(local, plugin.body)
  if (problem) {
    console.error(`::error::${problem}`)
    process.exit(1)
  }
  console.log(`${COPY} matches hermes-conduit-notifier main.`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main()
