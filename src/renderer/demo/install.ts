// Runs before the app's first module, which reads `window.conduit` as it loads.
import { createDemoBridge } from './bridge'
import { BOTS } from './data'
import { setSpeechOutput, speechOutput } from '../src/state/speechOutput'

window.conduit = createDemoBridge()

// A demo call's replies are read aloud by the browser's own voice: there's no Hermes to speak them.
try {
  for (const bot of BOTS) if (speechOutput(bot.name) === 'hermes') setSpeechOutput(bot.name, 'computer')
} catch {
  // No storage: the call shows the replies without reading them.
}
