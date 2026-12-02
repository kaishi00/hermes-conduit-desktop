/**
 * Settings search: every setting Settings draws, on its home and on the
 * pages under it, by the words its row shows. Each entry names the page it's
 * on and the `data-setting` anchor its row carries, so a search result opens
 * that page and lands on the row (revealSetting.ts).
 *
 * Kept from drifting by test/settingsIndex.test.ts: every entry's anchor is
 * on a row in the code, every anchor in the code has an entry, and a new row
 * on a Settings page (a `<dt>`, a `.pset-row`, a switch) needs an entry
 * whose words include its label. The config pages' rows come from their own
 * sections (profileConfig.ts), so they never need listing here.
 */
import { t } from '../../../shared/i18n'
import { advancedSections, chatSections, memorySections, workspaceSections, type Section } from './profileConfig'

export type SettingsPage =
  | 'main'
  | 'usage'
  | 'models'
  | 'capabilities'
  | 'memory'
  | 'workspace'
  | 'advanced'
  | 'chat'
  | 'plugin'
  | 'vault'
  | 'appearance'
  | 'multiplayer'
  | 'voice'
  | 'calls'
  | 'pulse'
  | 'directory'
  | 'iphone'

/** What a page or a setting needs before Settings offers it. */
export type SettingNeed = 'connected' | 'links' | 'directory' | 'host'

export interface IndexedSetting {
  /** The `data-setting` anchor on its row; a page's own entry is `page.<page>`. */
  id: string
  label: string
  page: SettingsPage
  /** The heading it sits under on its page, or the voice mode it belongs to. */
  section?: string
  /** More words it answers to: its caption, its choices, what it's often called. */
  terms?: string[]
  /** Where to land when its row isn't drawn (another voice mode, a switch that's off). */
  fallback?: string
  needs?: SettingNeed
}

interface PageInfo {
  title: () => string
  detail: () => string
  needs?: SettingNeed
}

/** Settings home's links, in its order: a page's title and the line beside it. */
export const SETTINGS_PAGES: Record<Exclude<SettingsPage, 'main'>, PageInfo> = {
  models: { title: () => t('Models'), detail: () => t('Chat model and helper models'), needs: 'connected' },
  usage: { title: () => t('Usage'), detail: () => t('Tokens, cost and provider quota'), needs: 'connected' },
  chat: { title: () => t('Chat'), detail: () => t('Response behavior, visibility, and timezone'), needs: 'connected' },
  workspace: { title: () => t('Workspace & safety'), detail: () => t('Working directory, approvals, and privacy'), needs: 'connected' },
  memory: { title: () => t('Memory & delegation'), detail: () => t('Memory, compression, and child agents'), needs: 'connected' },
  advanced: { title: () => t('Advanced'), detail: () => t('Turn limits, terminal, and tool output'), needs: 'connected' },
  capabilities: { title: () => t('Capabilities'), detail: () => t('Skills, tools, connectors, and plugins'), needs: 'connected' },
  vault: { title: () => t('Passwords & logins'), detail: () => t('Logins, cards and password managers Hermes signs in with'), needs: 'connected' },
  multiplayer: { title: () => t('Multiplayer'), detail: () => t("Rooms with other people's agents"), needs: 'links' },
  pulse: { title: () => t('Pulse'), detail: () => t('When Pulse speaks up'), needs: 'connected' },
  directory: { title: () => t('Bot directory'), detail: () => t('Who can find what your bots have'), needs: 'directory' },
  plugin: { title: () => t('Conduit plugin'), detail: () => t('Version, updates and what it does here'), needs: 'connected' },
  voice: { title: () => t('Voice'), detail: () => t('Speech providers, credentials, and device opt-in') },
  calls: { title: () => t('Calls from Hermes'), detail: () => t('When Hermes may phone you') },
  appearance: { title: () => t('Appearance'), detail: () => t('Choose how Conduit appears across the app.') },
  iphone: { title: () => t('Conduit on iPhone'), detail: () => t('iPhone, iPad, Apple Watch and CarPlay') }
}

/** The anchor a config page's row carries (ConfigPage's FieldRow), from its config key. */
export const configSettingId = (key: string) => `config.${key}`

const fromSections = (page: SettingsPage, sections: Section[]): IndexedSetting[] =>
  sections.flatMap(section =>
    section.fields.map(field => ({
      id: configSettingId(field.key),
      label: field.label,
      page,
      section: section.title,
      terms: [field.help, ...(field.control.kind === 'options' ? field.control.options.map(o => o.label) : [])],
      needs: 'connected' as const
    }))
  )

/** The settings drawn by hand, page by page (the config pages' come from their sections). */
function drawnSettings(): IndexedSetting[] {
  const connection = t('Connection')
  const app = t('App')
  const support = t('Support')
  const voiceMode = t('Voice mode')
  const readAloud = t('Read Aloud')
  const liveStyle = t('Live call style')
  const pulseQuiet = t('Quiet times')
  const behind = t('Behind the scenes')
  const modes = [t('Classic'), t('Gemini Live'), t('Qwen Live'), t('GPT-Live'), t('Grok Live'), t('Local Live')]
  return [
    // Settings home: Connection.
    { id: 'main.profile', label: t('Profile'), page: 'main', section: connection, terms: [t('Edit profile')] },
    { id: 'main.connection', label: t('Connection'), page: 'main', section: connection, terms: [t('Connected'), t('Not connected')] },
    {
      id: 'main.hosts',
      label: 'Hermes',
      page: 'main',
      section: connection,
      terms: [t('Add another Hermes…'), t('Rename Dashboard'), t('Switch'), t('Connection Setup'), t('Sign out')]
    },
    { id: 'main.dashboard', label: t('Dashboard'), page: 'main', section: connection },
    { id: 'main.signedIn', label: t('Signed in with'), page: 'main', section: connection, terms: [t('Sign out')] },
    { id: 'main.version', label: t('Version'), page: 'main', section: connection, terms: [t('Update Hermes')] },
    { id: 'main.gateway', label: t('Gateway'), page: 'main', section: connection },
    // Settings home: App.
    { id: 'main.textSize', label: t('Chat text size'), page: 'main', section: app },
    { id: 'main.chatWidth', label: t('Chat width'), page: 'main', section: app, terms: [t('Comfortable'), t('Wide'), t('Full width')] },
    { id: 'main.attachments', label: t('Attachments'), page: 'main', section: app, terms: [t('Maximum file size')] },
    {
      id: 'main.notifications',
      label: t('Notifications'),
      page: 'main',
      section: app,
      terms: [t('When a reply finishes or something needs you in a chat you’re not looking at')]
    },
    { id: 'main.badge', label: t('App icon badge'), page: 'main', section: app },
    { id: 'main.language', label: t('Language'), page: 'main', section: app },
    { id: 'main.keyboard', label: t('Keyboard'), page: 'main', section: app, terms: [t('Keyboard Shortcuts')] },
    { id: 'main.quickAsk', label: t('Quick Ask'), page: 'main', section: app, terms: [t('Opens a small window to ask Hermes from anywhere.')] },
    { id: 'main.liveCallKey', label: t('Live Call'), page: 'main', section: app },
    { id: 'main.liveCallHereKey', label: t('Call in This Chat'), page: 'main', section: app },
    { id: 'main.lock', label: t('Lock'), page: 'main', section: app },
    { id: 'main.askDashboard', label: t('Saved Dashboards'), page: 'main', section: app, terms: [t('Ask Which Dashboard at Launch')] },
    { id: 'main.combine', label: t('Combine Dashboards'), page: 'main', section: app },
    { id: 'main.openAtSignIn', label: t('Open at Sign-In'), page: 'main', section: app, terms: [t('Open Conduit when I sign in to this computer')] },
    { id: 'main.reopenChatWindows', label: t('Chat Windows'), page: 'main', section: app, terms: [t('Reopen Chat Windows')] },
    { id: 'main.menuBar', label: t('Menu Bar'), page: 'main', section: app, terms: [t('Hide from the Dock when the window is closed')] },
    { id: 'main.graphics', label: t('Graphics'), page: 'main', section: app, terms: [t('Use graphics acceleration')] },
    { id: 'main.updates', label: t('Updates'), page: 'main', section: app, terms: [t('Install updates automatically')] },
    // Settings home: Control from Hermes.
    {
      id: 'main.pcControl',
      label: t('Let bots control this computer'),
      page: 'main',
      section: t('Control from Hermes'),
      terms: [t('Bots you pick can see this screen, click and type, wherever their Hermes runs')]
    },
    { id: 'main.pcName', label: t('This computer’s name'), page: 'main', section: t('Control from Hermes') },
    { id: 'main.pcBots', label: t('Bots allowed'), page: 'main', section: t('Control from Hermes') },
    // Settings home: Browser (each bot's guard in the browser it shares with the user).
    {
      id: 'main.browserLinks',
      label: t('Open links in'),
      page: 'main',
      section: t('Browser'),
      terms: [t('Default browser'), t('Conduit’s browser'), t('Where a link in a chat opens when you click it. A right-click on a link offers both.')],
      needs: 'connected'
    },
    {
      id: 'main.browserCalls',
      label: t('Voice calls'),
      page: 'main',
      section: t('Browser'),
      terms: [
        t('Read pages aloud'),
        t('In a call, the voice is told which page is showing here, and can open a page, scroll it and go back on its own. With this on, it can also read the page to you: the page’s text then goes to the company that runs the call’s voice. Applies to the next call.')
      ],
      needs: 'connected'
    },
    { id: 'main.browserBot', label: t('Bot'), page: 'main', section: t('Browser'), terms: [t('Each bot has a browser of its own: its tabs, its sign-ins, and what it may do there without asking.')], needs: 'connected' },
    {
      id: 'main.browserGuard',
      label: t('Ask before the bot presses'),
      page: 'main',
      section: t('Browser'),
      terms: [t('What buys, sends or deletes'), t('Everything'), t('Nothing (never ask)'), t('A press that’s held waits for your OK on a card in the chat, and nothing is pressed until you answer. Your own clicks are never held.')],
      needs: 'connected'
    },
    { id: 'main.browserAllowed', label: t('Always allowed'), page: 'main', section: t('Browser'), terms: [t('Nothing yet. “Always allow” on a card adds its site here.')], needs: 'connected' },
    { id: 'main.browserData', label: t('Browsing data'), page: 'main', section: t('Browser'), terms: [t('Clear Browsing Data…')], needs: 'connected' },
    // Settings home: Support.
    { id: 'main.lastCall', label: t('Last live call'), page: 'main', section: support },
    { id: 'main.lastReadAloud', label: t('Last Read Aloud'), page: 'main', section: support },
    { id: 'main.deviceReports', label: t('Device reports'), page: 'main', section: support },

    // Voice.
    { id: 'voice.readAloud', label: readAloud, page: 'voice', terms: [t('Read replies aloud')] },
    { id: 'voice.speed', label: t('Speed'), page: 'voice', section: readAloud },
    { id: 'voice.readAloudVoice', label: t('Speaking voice'), page: 'voice', section: readAloud, terms: [t('Speaks with')] },
    { id: 'voice.mode', label: voiceMode, page: 'voice', terms: modes },
    { id: 'voice.liveVoice', label: t('Voice'), page: 'voice', section: voiceMode, fallback: 'voice.mode' },
    { id: 'voice.webLookups', label: t('Web lookups'), page: 'voice', section: voiceMode, terms: [t('Google Search'), t('Hermes web search')], fallback: 'voice.mode' },
    { id: 'voice.liveMemory', label: t('Use Hermes memory'), page: 'voice', section: voiceMode, fallback: 'voice.mode' },
    { id: 'voice.livePersonality', label: t('Use Hermes personality'), page: 'voice', section: voiceMode, fallback: 'voice.mode' },
    { id: 'voice.gptBilling', label: t('Billing'), page: 'voice', section: t('GPT-Live'), terms: [t('ChatGPT plan')], fallback: 'voice.mode' },
    { id: 'voice.gptLimit', label: t('Time limit per call'), page: 'voice', section: t('GPT-Live'), fallback: 'voice.mode' },
    { id: 'voice.pushToTalk', label: t('Push to talk'), page: 'voice', section: t('Classic'), fallback: 'voice.mode' },
    { id: 'voice.continuous', label: t('Continuous Conversation'), page: 'voice', section: t('Classic'), fallback: 'voice.mode' },
    { id: 'voice.listensWith', label: t('Listens with'), page: 'voice', section: t('Classic'), terms: [t('Speech to text')], fallback: 'voice.mode' },
    { id: 'voice.speaksWith', label: t('Speaks with'), page: 'voice', section: t('Classic'), terms: [t('OpenAI-compatible service'), 'fish.audio', t('Your speech server')], fallback: 'voice.readAloudVoice' },
    { id: 'voice.calls', label: t('Calls'), page: 'voice' },
    { id: 'voice.talkOver', label: t('Talk over it on the speaker'), page: 'voice', section: t('Calls'), fallback: 'voice.calls' },
    { id: 'voice.saveCalls', label: t('Save calls to Sessions'), page: 'voice', section: voiceMode, fallback: 'voice.mode' },
    { id: 'voice.animateCallOrb', label: t('Animate the call orb'), page: 'voice', section: t('Calls') },
    { id: 'voice.greeting', label: t('Greet me when a call connects'), page: 'voice', section: liveStyle, terms: [t('Greeting')], fallback: 'voice.mode' },
    { id: 'voice.tone', label: t('Tone'), page: 'voice', section: liveStyle, fallback: 'voice.mode' },
    { id: 'voice.answerLength', label: t('Answer length'), page: 'voice', section: liveStyle, fallback: 'voice.mode' },
    { id: 'voice.backchannels', label: t('Backchannels'), page: 'voice', section: liveStyle, fallback: 'voice.mode' },
    { id: 'voice.askFirst', label: t('Ask before sending to Hermes'), page: 'voice', section: liveStyle, fallback: 'voice.mode' },
    { id: 'voice.instructions', label: t('Your instructions'), page: 'voice', section: liveStyle, fallback: 'voice.mode' },
    { id: 'voice.whatSent', label: t('What Conduit sends'), page: 'voice', section: liveStyle, fallback: 'voice.mode' },
    { id: 'voice.wake', label: t('Wake phrase'), page: 'voice', terms: [t('Listen for a wake phrase'), t('Wake phrases'), t('Start a new conversation')], needs: 'host' },

    // Calls from Hermes.
    { id: 'calls.enabled', label: t('Hermes can call me'), page: 'calls' },
    { id: 'calls.whenAsked', label: t('Call when I ask'), page: 'calls', fallback: 'calls.enabled' },
    { id: 'calls.decides', label: t('Hermes decides when to call'), page: 'calls', fallback: 'calls.enabled' },
    { id: 'calls.alerts', label: t('Call about approvals and questions'), page: 'calls', fallback: 'calls.enabled' },
    { id: 'calls.quietAtScreen', label: t("Wait while I'm at a screen"), page: 'calls', fallback: 'calls.enabled' },
    { id: 'calls.spacing', label: t('Time between calls'), page: 'calls', fallback: 'calls.enabled' },
    { id: 'calls.perHour', label: t('Calls per hour'), page: 'calls', fallback: 'calls.enabled' },
    { id: 'calls.perDay', label: t('Calls per day'), page: 'calls', fallback: 'calls.enabled' },

    // Chat, below the profile's rows: this computer's.
    { id: 'chat.takeover', label: t('Take over automatically'), page: 'chat', section: t('Chats open on your computer') },
    { id: 'chat.stepSummaries', label: t('Describe finished steps'), page: 'chat', section: t('Step summaries') },
    { id: 'chat.replySpeed', label: t('Show reply speed'), page: 'chat', section: t('Reply speed'), terms: [t('Show reply speed in the composer')] },
    { id: 'chat.cronReportsOpen', label: t('Open reports in full'), page: 'chat', section: t('Scheduled job reports') },
    { id: 'chat.promptCache', label: t('Show prompt cache in the composer'), page: 'chat', section: t('Prompt cache'), terms: [t('Cache live'), t('Cache cold')] },
    { id: 'chat.suggest', label: t('Suggest replies'), page: 'chat', section: t('Predictive') },
    { id: 'chat.suggestCount', label: t('How many'), page: 'chat', section: t('Predictive'), fallback: 'chat.suggest' },
    { id: 'chat.suggestPause', label: t('Suggest while I pause'), page: 'chat', section: t('Predictive'), fallback: 'chat.suggest' },
    { id: 'chat.pauseBefore', label: t('Pause before asking'), page: 'chat', section: t('Predictive'), fallback: 'chat.suggest' },
    { id: 'chat.followUp', label: t('Let Hermes follow up'), page: 'chat', section: t('Predictive'), fallback: 'chat.suggest' },
    { id: 'chat.startAfter', label: t('Start asking after'), page: 'chat', section: t('Predictive'), fallback: 'chat.suggest' },
    { id: 'chat.predictionModel', label: t('Predictions use'), page: 'chat', section: t('Predictive'), fallback: 'chat.suggest' },

    // Workspace & safety, below the profile's rows.
    { id: 'workspace.terminals', label: t('Allow terminals'), page: 'workspace', section: t('Terminals') },

    // Models.
    { id: 'models.chat', label: t('Chat model'), page: 'models', terms: [t('New chats')] },
    { id: 'models.helpers', label: t('Helper models'), page: 'models' },
    { id: 'models.image', label: t('Image generation'), page: 'models' },

    // Memory & delegation, below the profile's rows.
    { id: 'memory.delegateModel', label: t('Delegate model'), page: 'memory', terms: [t('Inherit chat model')] },
    { id: 'memory.pauseDelegation', label: t('Pause delegation'), page: 'memory' },

    // Capabilities' tabs.
    { id: 'capabilities.skills', label: t('Skills'), page: 'capabilities', terms: [t('Skill Hub')] },
    { id: 'capabilities.tools', label: t('Tools'), page: 'capabilities', terms: [t('Toolsets')] },
    { id: 'capabilities.connectors', label: t('Connectors'), page: 'capabilities' },
    { id: 'capabilities.plugins', label: t('Plugins'), page: 'capabilities' },

    // Passwords & logins.
    { id: 'vault.managers', label: t('Password managers'), page: 'vault' },

    // Pulse.
    {
      id: 'directory.categories',
      label: t('Who can find what'),
      page: 'directory',
      terms: [t('Private'), t('Selected bots'), t('My bots'), t('Documents'), t('Identity documents'), t('Health'), t('Finance'), t('Accounts and access'), t('Inventories'), t('Knowledge'), t('Duties')]
    },
    { id: 'pulse.enabled', label: t('Pulse'), page: 'pulse', terms: [t('Pulse is running on the dashboard.')] },
    { id: 'pulse.howOften', label: t('How often'), page: 'pulse', section: t('When Pulse speaks up'), fallback: 'pulse.enabled' },
    { id: 'pulse.look', label: t('Look through your chats'), page: 'pulse', section: t('When Pulse speaks up'), fallback: 'pulse.enabled' },
    { id: 'pulse.brief', label: t('Morning brief'), page: 'pulse', section: t('When Pulse speaks up'), fallback: 'pulse.enabled' },
    {
      id: 'pulse.private',
      label: t('Hide private reminders on the Lock Screen'),
      page: 'pulse',
      section: t('When Pulse speaks up'),
      fallback: 'pulse.enabled'
    },
    { id: 'pulse.quietDays', label: t('Quiet days'), page: 'pulse', section: pulseQuiet, fallback: 'pulse.enabled' },
    { id: 'pulse.vacation', label: t('Vacation'), page: 'pulse', section: pulseQuiet, terms: [t('Back on')], fallback: 'pulse.enabled' },
    { id: 'pulse.night', label: t('Night'), page: 'pulse', section: pulseQuiet, terms: [t('Night starts'), t('Night ends')], fallback: 'pulse.enabled' },
    { id: 'pulse.note', label: t('What you want from Pulse'), page: 'pulse', terms: [t('Note to Pulse')], fallback: 'pulse.enabled' },
    { id: 'pulse.profiles', label: t('Profiles'), page: 'pulse', section: t('What Pulse reads'), terms: [t('Leave out')], fallback: 'pulse.enabled' },
    { id: 'pulse.memory', label: t('Memory'), page: 'pulse', section: t('What Pulse reads'), terms: [t('What Pulse remembers')], fallback: 'pulse.enabled' },
    { id: 'pulse.lookFirst', label: t('Look things up first'), page: 'pulse', section: t('What Pulse reads'), fallback: 'pulse.enabled' },
    {
      id: 'pulse.behind',
      label: behind,
      page: 'pulse',
      terms: [t('Budgets, memory, next look, time zone, a look through your chats now and recent checks.'), t('Time zone')],
      fallback: 'pulse.enabled'
    },
    { id: 'pulse.memoryTokens', label: t('Memory tokens a day'), page: 'pulse', section: behind, fallback: 'pulse.behind' },
    { id: 'pulse.followupTokens', label: t('Follow-up tokens a day'), page: 'pulse', section: behind, fallback: 'pulse.behind' },

    // Appearance.
    { id: 'appearance.openOn', label: t('Open on'), page: 'appearance' },
    { id: 'appearance.theme', label: t('Theme'), page: 'appearance' },
    { id: 'appearance.icon', label: t('App icon'), page: 'appearance' },
    { id: 'appearance.accent', label: t('Accent color'), page: 'appearance', terms: [t('Custom color')] },
    { id: 'appearance.textStyle', label: t('Chat text style'), page: 'appearance' }
  ]
}

/**
 * Everything Settings search finds, in the current language: each page, the
 * rows drawn by hand, and the config pages' rows from their sections.
 */
export function settingsIndex(): IndexedSetting[] {
  const pages = (Object.keys(SETTINGS_PAGES) as Exclude<SettingsPage, 'main'>[]).map(page => ({
    id: `page.${page}`,
    label: SETTINGS_PAGES[page].title(),
    page,
    terms: [SETTINGS_PAGES[page].detail()],
    needs: SETTINGS_PAGES[page].needs
  }))
  const drawn = drawnSettings().map(entry => {
    const needs = entry.page === 'main' ? entry.needs : (entry.needs ?? SETTINGS_PAGES[entry.page].needs)
    return needs ? { ...entry, needs } : entry
  })
  return [
    ...pages,
    ...drawn,
    ...fromSections('chat', chatSections({})),
    ...fromSections('workspace', workspaceSections()),
    ...fromSections('memory', memorySections()),
    ...fromSections('advanced', advancedSections())
  ]
}

/** Lower case, accents dropped, so "resume" finds "Résumé" and "ZEITZONE" finds "Zeitzone". */
export const folded = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase()

/** Where an entry is, for its result: the page, then the heading or mode it's under. */
export function settingPlace(entry: IndexedSetting): string[] {
  // A page found by its name is a row on Settings home.
  const place = entry.page === 'main' || entry.id.startsWith('page.') ? [t('Settings')] : [SETTINGS_PAGES[entry.page].title()]
  if (entry.section && entry.section !== place[0] && entry.section !== entry.label) place.push(entry.section)
  return place
}

/**
 * The entries a search finds, best first: every word typed must appear in
 * the entry's label, place or other words. A label that starts with the
 * search comes first, then one with a word that does, then one that holds
 * it, then a match only in the other words; ties keep Settings' order.
 */
export function searchSettings(entries: readonly IndexedSetting[], query: string): IndexedSetting[] {
  const words = folded(query).split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const whole = words.join(' ')
  const scored: { entry: IndexedSetting; score: number; order: number }[] = []
  entries.forEach((entry, order) => {
    const label = folded(entry.label)
    const haystack = [label, ...settingPlace(entry).map(folded), ...(entry.terms ?? []).map(folded)].join('\n')
    if (!words.every(word => haystack.includes(word))) return
    const score = label.startsWith(whole)
      ? 0
      : label.split(/[\s\-–—/&·,.()]+/).some(part => part.startsWith(words[0]!))
        ? 1
        : label.includes(words[0]!)
          ? 2
          : 3
    scored.push({ entry, score, order })
  })
  return scored.sort((a, b) => a.score - b.score || a.order - b.order).map(s => s.entry)
}
