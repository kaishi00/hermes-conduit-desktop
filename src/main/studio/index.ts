/**
 * Conduit Studio in the main process: the productions the person opened
 * (registry.json in Conduit's data folder), FFmpeg, the local server agents
 * reach through the MCP bridge, and the Studio window.
 *
 * A production is any folder with a scene project in it; Studio keeps its own
 * files in the folder's `.conduit-studio`, so the production moves with the
 * folder and nothing is uploaded anywhere.
 */
import { app, BrowserWindow, dialog, ipcMain, nativeTheme, shell, type IpcMainInvokeEvent } from 'electron'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { copyFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, delimiter, join } from 'node:path'
import { t } from '../../shared/i18n'
import { NEED_FILE, cutCopyName, filmChatTitle, shownState, type ChangeKind, type FrameMark, type Plan, type ProductionCard, type ProductionEntry, type StudioView, type Track } from '../../shared/studio'
import { resolvedLanguage } from '../settings'
import { keepWindowPlace, openingPlace } from '../windowPlaces'
import { pcControlState } from '../pcControl'
import { HermesRelay, reachWith, type HermesLink } from './hermes'
import { toolVersion, type Tools } from './media'
import { DATA_DIR, POSTER, Production, forgetGlance, glanceOf, type CommandTrust } from './production'
import { fileTrust } from './trust'
import { CodexHost, savedThread, type CodexProduction } from './codex'
import { ClaudeHost, savedClaude } from './claude'
import { FilmChats } from './filmChat'
import { bridgeEntry, findNode } from './bridgeLaunch'
import { localReach } from './reach'
import { electronSceneRenderer } from './render'
import { StudioServer, type AgentInfo } from './server'

/** IPC channels of the Studio window, written out again in its sandboxed preload (src/preload/studio.ts). */
export const STUDIO_IPC = {
  list: 'conduit:studio-list',
  poster: 'conduit:studio-poster',
  openFolder: 'conduit:studio-open-folder',
  open: 'conduit:studio-open',
  forget: 'conduit:studio-forget',
  view: 'conduit:studio-view',
  act: 'conduit:studio-act',
  mcpConfig: 'conduit:studio-mcp-config',
  language: 'conduit:studio-language',
  changed: 'conduit:studio-changed',
  settings: 'conduit:studio-settings',
  /** Main asks the window to show a production (from a chat's side panel). */
  show: 'conduit:studio-show'
} as const

const dataDir = () => join(app.getPath('userData'), 'studio')
/** Videos, or home where the system names no Videos folder (Linux without xdg-user-dirs). */
const videosDir = () => {
  try {
    return app.getPath('videos')
  } catch {
    return app.getPath('home')
  }
}
/** Where bot-started productions go. */
export const studioHome = () => join(videosDir(), 'Conduit Studio')
const registryFile = () => join(dataDir(), 'registry.json')
const trustFile = () => join(dataDir(), 'commands.json')

/**
 * The person's answers to render commands, by production folder: in Conduit's own data folder, so a production
 * folder that arrives from someone else can't carry its own permission to run a command.
 */
const commandTrust: CommandTrust = fileTrust(trustFile)
export const endpointFile = () => join(dataDir(), 'endpoint.json')
/**
 * The same address in the home folder: a packaged app (Claude desktop on Windows) gives what it starts a
 * private copy of AppData, where an old endpoint.json from a Conduit started inside it can outlive that Conduit.
 * The bridge reads both and skips one whose Conduit has quit.
 */
export const homeEndpointFile = () => join(homedir(), '.conduit', 'studio-endpoint.json')

// ---- FFmpeg: Conduit doesn't ship it; it finds the one on this computer

let tools: Tools | null = null
let toolsProblem: string | null = 'Looking for FFmpeg…'

function candidates(name: string): string[] {
  const exe = process.platform === 'win32' ? `${name}.exe` : name
  const out = (process.env.PATH ?? '').split(delimiter).filter(Boolean).map(d => join(d, exe))
  if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local')
    out.push(join(local, 'Microsoft', 'WinGet', 'Links', exe))
    const pkgs = join(local, 'Microsoft', 'WinGet', 'Packages')
    try {
      for (const p of readdirSync(pkgs).filter(d => /ffmpeg/i.test(d)))
        for (const v of readdirSync(join(pkgs, p))) out.push(join(pkgs, p, v, 'bin', exe))
    } catch {
      /* no winget packages */
    }
    out.push(join('C:', 'ffmpeg', 'bin', exe), join(process.env.ProgramFiles ?? 'C:\\Program Files', 'ffmpeg', 'bin', exe))
  } else out.push(join('/opt/homebrew/bin', exe), join('/usr/local/bin', exe), join('/usr/bin', exe))
  return [...new Set(out)].filter(f => existsSync(f))
}

export async function findTools(): Promise<void> {
  for (const ffmpeg of candidates('ffmpeg')) {
    const ffprobe = ffmpeg.replace(/ffmpeg(\.exe)?$/i, m => m.replace(/ffmpeg/i, 'ffprobe'))
    if ((await toolVersion(ffmpeg)) && (await toolVersion(ffprobe))) {
      tools = { ffmpeg, ffprobe }
      toolsProblem = null
      for (const p of productions.values()) p.start()
      return
    }
  }
  tools = null
  toolsProblem =
    process.platform === 'win32'
      ? 'Studio needs FFmpeg to render. Install it (winget install Gyan.FFmpeg), then reopen Studio.'
      : process.platform === 'darwin'
        ? 'Studio needs FFmpeg to render. Install it (brew install ffmpeg), then reopen Studio.'
        : 'Studio needs FFmpeg to render. Install it with your package manager, then reopen Studio.'
}

// ---- productions

const productions = new Map<string, Production>()
let lastUsed: string | null = null
let server: StudioServer | null = null
let relay: HermesRelay | null = null
let studioWindow: BrowserWindow | null = null
let codex: CodexHost | null = null
let claude: ClaudeHost | null = null
let filmChats: FilmChats | null = null
/** The open production an agent object belongs to (a production pokes its own agents). */
const holderOf = (a: { id: string }) => [...productions.values()].find(p => p.agentById(a.id) === a)
const reach = reachWith(
  localReach,
  // a Hermes bot is reached in its chat for the film, made the first time Studio reaches it
  () =>
    relay && {
      capabilities: a => relay!.capabilities(a),
      poke: (a, text) => {
        const p = holderOf(a)
        return p && filmChats ? filmChats.poke(p, a, text, (b, t) => relay!.poke(b, t)) : relay!.poke(a, text)
      }
    },
  () => codex && { capabilities: a => codex!.capabilities(a, agentProductionOf(a)), poke: (a, text) => codex!.poke(a, agentProductionOf(a), text) },
  () => claude && { capabilities: a => claude!.capabilities(a, agentProductionOf(a)), poke: (a, text) => claude!.poke(a, agentProductionOf(a), text) }
)

function asCodexProduction(p: Production): CodexProduction {
  return { id: p.id, title: p.title, folder: p.folder, data: p.data, log: line => p.log(line), changed: () => p.changed(), turnEnded: key => p.turnEnded(key), said: (key, text) => p.said(key, text) }
}

/** The open production a Codex or Claude Code agent belongs to, by the thread or session Studio kept for it. */
function agentProductionOf(a: { sessionId?: string; id?: string }): CodexProduction | undefined {
  const open = [...productions.values()]
  const p = open.find(x => !!a.sessionId && (savedThread(x.data)?.key === a.sessionId || savedClaude(x.data)?.key === a.sessionId)) ?? open.find(x => !!a.id && !!x.agentById(a.id))
  return p && asCodexProduction(p)
}

/** The dashboards Conduit is connected to, for the Hermes bots' relay; main's index sets them once. */
let hermesHosts: { hosts: () => string[]; link: (host: string) => HermesLink | null } = { hosts: () => [], link: () => null }
/** The address of Conduit's own chat page for a chat, docked (main's index sets it): '' when the app page isn't loaded. */
let chatPage: (chat: { id: string; host: string; profile: string; title: string; author: string; studio: true }) => string = () => ''
/** Main's index says how a docked chat in Studio's window is let in and wired (its gateway calls and events). */
let watchChats: (win: BrowserWindow) => void = () => {}
export function setStudioChats(c: { page: typeof chatPage; watch: typeof watchChats }): void {
  chatPage = c.page
  watchChats = c.watch
}
export function setStudioHermes(h: typeof hermesHosts): void {
  hermesHosts = h
}

function readRegistry(): ProductionEntry[] {
  try {
    const r = JSON.parse(readFileSync(registryFile(), 'utf8')) as ProductionEntry[]
    return Array.isArray(r) ? r : []
  } catch {
    return []
  }
}

function writeRegistry(list: ProductionEntry[]): void {
  mkdirSync(dataDir(), { recursive: true })
  writeFileSync(registryFile(), JSON.stringify(list, null, 1))
}

function remember(p: Production): void {
  const list = readRegistry().filter(e => e.id !== p.id && e.folder !== p.folder)
  writeRegistry([{ id: p.id, title: p.title, folder: p.folder, opened: Date.now() }, ...list].slice(0, 50))
}

/** A renamed production keeps its place in the list, under its new name. */
function retitle(p: Production): void {
  const list = readRegistry()
  if (!list.some(e => e.id === p.id && e.title !== p.title)) return
  writeRegistry(list.map(e => (e.id === p.id ? { ...e, title: p.title } : e)))
}

function openProduction(folder: string): Production {
  for (const p of productions.values()) if (p.folder === folder) return p
  const p = new Production({ folder, tools: () => tools, renderer: electronSceneRenderer(), reach, trust: commandTrust, clipPage: (id, scene) => server?.clipPage(id, scene) ?? 'about:blank' })
  p.on('change', () => {
    studioWindow?.webContents.send(STUDIO_IPC.changed, p.id)
    besideChanged(p.id)
  })
  productions.set(p.id, p)
  remember(p)
  if (tools) p.start()
  return p
}

function byId(id: string): Production | undefined {
  if (productions.has(id)) return productions.get(id)
  const e = readRegistry().find(x => x.id === id)
  return e && existsSync(join(e.folder, DATA_DIR)) ? openProduction(e.folder) : undefined
}

function forAgent(info: AgentInfo): Production | undefined {
  // a bot: the production it last worked on here, else the one the person has open
  if (info.kind === 'hermes') {
    const filmOf = info.sessionId ? [...productions.values()].find(p => p.hermesAgent(info.host ?? '', info.profile ?? '')?.chat === info.sessionId) : undefined
    if (filmOf) return filmOf
    const mine = [...productions.values()]
      .map(p => ({ p, a: p.hermesAgent(info.host ?? '', info.profile ?? '') }))
      .filter(x => x.a)
      .sort((x, y) => (y.a!.lastCall || 0) - (x.a!.lastCall || 0))[0]
    return mine?.p ?? (lastUsed ? productions.get(lastUsed) : undefined)
  }
  const norm = (f: string) => (process.platform === 'win32' ? f.toLowerCase() : f).replace(/[\\/]+$/, '')
  const cwd = info.cwd ? norm(info.cwd) : null
  if (cwd) {
    const open = [...productions.values()].find(p => cwd === norm(p.folder) || cwd.startsWith(norm(p.folder) + (process.platform === 'win32' ? '\\' : '/')))
    if (open) return open
    const known = readRegistry().find(e => cwd === norm(e.folder) || cwd.startsWith(norm(e.folder) + (process.platform === 'win32' ? '\\' : '/')))
    if (known) return byId(known.id)
  }
  return lastUsed ? productions.get(lastUsed) : undefined
}

function byTitle(title: string): Production | undefined {
  const want = title.trim().toLowerCase()
  for (const p of productions.values()) if (p.title.trim().toLowerCase() === want) return p
  const e = readRegistry().find(x => x.title.trim().toLowerCase() === want && existsSync(join(x.folder, DATA_DIR)))
  return e ? byId(e.id) : undefined
}

function startProduction(folder: string, title?: string): Production {
  const p = openProduction(folder)
  if (title) p.configure({ title })
  remember(p)
  lastUsed = p.id
  studioWindow?.webContents.send(STUDIO_IPC.changed, p.id)
  return p
}

/** A folder of its own in Studio's home, named after the production; numbered when the name is taken. */
function startRemote(title: string): Production {
  const base = title.replace(/[<>:"/\\|?*\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '').slice(0, 80) || 'Production'
  let folder = join(studioHome(), base)
  for (let i = 2; existsSync(folder); i++) folder = join(studioHome(), `${base} ${i}`)
  mkdirSync(folder, { recursive: true })
  return startProduction(folder, title.slice(0, 120))
}

/**
 * Whether the config can leave the data file out: the installed app on the data folder it always uses (no
 * --user-data-dir, not a dev run, devProfile.ts), and the home folder's copy written and naming this Conduit (a
 * locked-down home may refuse it, and then the config names the data file as before).
 */
export function foundThroughHome(): boolean {
  if (!app.isPackaged || app.commandLine.hasSwitch('user-data-dir')) return false
  try {
    return (JSON.parse(readFileSync(homeEndpointFile(), 'utf8')) as { pid?: number }).pid === process.pid
  } catch {
    return false
  }
}

/** Node 18+ on a Windows PC, found each time Studio starts; the bridge runs under it there (bridgeLaunch.ts). */
let bridgeNode: string | null = null
let nodeProbe: Promise<void> = Promise.resolve()
let nodeProbeRun = 0

/** Forgets the Node found before and, when Studio starts or its config is copied, looks again; a look that a stop or a newer start overtook is dropped. */
function probeNode(look: boolean): void {
  bridgeNode = null
  const run = ++nodeProbeRun
  nodeProbe = Promise.resolve()
  if (!look || process.platform !== 'win32' || !app.isPackaged) return
  nodeProbe = findNode().then(n => {
    if (run === nodeProbeRun) bridgeNode = n
  }, () => {})
}

/** The MCP config an agent on this computer adds once to reach Studio; only Studio's own Codex names a production. */
export function mcpConfig(productionId?: string): object {
  // Main is bundled into out/main, so resources/ is two folders up however the app was started.
  const bridge = app.isPackaged ? join(process.resourcesPath, 'studio-mcp.js') : join(__dirname, '../../resources', 'studio-mcp.js')
  return {
    mcpServers: {
      'conduit-studio': bridgeEntry({
        platform: process.platform,
        packaged: app.isPackaged,
        execPath: process.execPath,
        bridge,
        node: bridgeNode,
        comspec: process.env.ComSpec,
        env: {
          // the installed app is found through the home folder's copy, so the config a person adds once names no
          // data file; a dev run, another data folder or an unwritable home names its own (and Studio's Codex)
          ...(productionId || !foundThroughHome() ? { STUDIO_ENDPOINT: endpointFile() } : {}),
          ...(productionId ? { STUDIO_PRODUCTION: productionId } : {})
        }
      })
    }
  }
}

// ---- beside a bot's chat: the production that bot works on, in the chat's side panel

let besideChanged: (id: string) => void = () => {}
/** Main's index says where a production's changes go (the main window and the chats' own windows). */
export function onStudioBesideChanged(fn: (id: string) => void): void {
  besideChanged = fn
}

/** The production a Hermes bot works on now (the open one it last called from), as the Studio window sees it. */
export function studioBeside(host: string, profile: string): StudioView | null {
  if (!server || typeof host !== 'string' || typeof profile !== 'string') return null
  let best: { p: Production; at: number } | null = null
  for (const p of productions.values()) {
    const a = p.hermesAgent(host, profile || 'default')
    if (a && (!best || a.lastCall > best.at)) best = { p, at: a.lastCall }
  }
  return best ? best.p.view(server.filesBase(best.p.id), toolsProblem) : null
}

/** What the side panel may do: a note on the Working Cut's frame, sent at once to the bot beside it. */
export async function studioBesideNote(id: string, note: { frame: number; text: string; host: string; profile: string }): Promise<{ ok: boolean; why?: string }> {
  const p = productions.get(id)
  if (!p || !server) return { ok: false, why: 'That production is no longer open.' }
  const text = String(note.text ?? '').trim().slice(0, 4000)
  if (!text) return { ok: false, why: 'Say what should change.' }
  const to = p.hermesAgent(String(note.host), String(note.profile || 'default'))?.id
  try {
    await act(id, { op: 'change', where: 'cut', cut: 'working', frame: Math.max(0, Math.floor(Number(note.frame) || 0)), text, now: true, to })
  } catch (e) {
    // the frame couldn't be read (FFmpeg gone, the Cut's file unreadable): say so where the note was typed
    return { ok: false, why: (e as Error).message }
  }
  return { ok: true }
}

// ---- the window

export function openStudioWindow(productionId?: string): void {
  if (!server) return
  if (productionId) lastUsed = productionId
  if (studioWindow && !studioWindow.isDestroyed()) {
    if (productionId) studioWindow.webContents.send(STUDIO_IPC.show, productionId)
    if (studioWindow.isMinimized()) studioWindow.restore()
    studioWindow.show()
    studioWindow.focus()
    return
  }
  const place = openingPlace('studio', { width: 1440, height: 900 }, { width: 960, height: 600 })
  const win = new BrowserWindow({
    ...place.bounds,
    minWidth: 960,
    minHeight: 600,
    show: false,
    title: 'Conduit Studio',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0b0d12' : '#f5f5f7',
    autoHideMenuBar: true,
    // the Room docks a bot's film chat as Conduit's own chat page; main's index lets in only that (watchChats)
    webPreferences: { preload: join(__dirname, '../preload/studio.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: true }
  })
  studioWindow = win
  watchChats(win)
  keepWindowPlace(win, 'studio', place)
  win.on('ready-to-show', () => (place.maximized ? win.maximize() : win.show()))
  win.on('closed', () => {
    studioWindow = null
    // nobody is watching a Cut once the window is gone, so tidying may take the file it held
    for (const p of productions.values()) p.showing(null)
  })
  // the window stays on its own page; the Stage's frame shows the scene's page; links open in the browser
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (ev, url) => {
    if (url !== win.webContents.getURL()) ev.preventDefault()
  })
  win.webContents.on('will-frame-navigate', ev => {
    if (!ev.isMainFrame && !/^https?:/i.test(ev.url)) ev.preventDefault()
  })
  const query = productionId ? `?p=${encodeURIComponent(productionId)}` : ''
  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(`${process.env.ELECTRON_RENDERER_URL}/studio.html${query}`)
  else void win.loadFile(join(__dirname, '../renderer/studio.html'), productionId ? { query: { p: productionId } } : undefined)
}

const fromStudio = (e: IpcMainInvokeEvent) => !!studioWindow && e.sender === studioWindow.webContents

/** A production as Home shows it: what its saved state holds, and while it is open, its render and the agents working. */
function card(r: ProductionEntry): ProductionCard {
  const missing = !existsSync(r.folder)
  const p = productions.get(r.id)
  const v = p && server ? p.view(server.filesBase(r.id), toolsProblem) : null
  return {
    ...r,
    open: !!p,
    missing,
    glance: missing ? null : glanceOf(r.folder),
    ...(v ? { rendering: v.rendering, working: v.agents.filter(a => shownState(a) === 'working').map(a => ({ id: a.id, name: a.name, ...(a.status ? { doing: a.status } : {}) })) } : {})
  }
}

function view(id: string): StudioView | null {
  const p = byId(id)
  if (!p || !server) return null
  lastUsed = id
  return p.view(server.filesBase(id), toolsProblem)
}

type Act =
  | { op: 'configure'; title?: string; sceneUrl?: string }
  | { op: 'plan'; plan: Plan }
  | { op: 'stage'; scene?: string; w?: number; h?: number; dur?: number }
  | { op: 'change'; where: 'stage' | 'cut' | 'shelf' | 'source' | 'board' | 'film'; cutKey?: string; mark?: FrameMark; overlay?: string; join?: number; beat?: string; source?: string; seconds?: [number, number]; scene?: string; kind?: ChangeKind; text?: string; t?: number; box?: number[] | null; object?: string | null; moves?: number[][] | null; inside?: { object: string; moves: number[][] }[] | null; cut?: string; frame?: number; range?: [number, number] | null; track?: Track; asset?: string; now?: boolean; to?: string; marks?: unknown }
  | { op: 'change-edit'; id: string; text?: string; kind?: ChangeKind }
  | { op: 'change-remove'; id: string }
  | { op: 'submit'; ids: string[] | null; to: string | null }
  | { op: 'approve-scene'; id: string; hash: string }
  | { op: 'approve-cut'; key?: string }
  | { op: 'save-pass'; name: string }
  | { op: 'approve-asset'; id: string }
  | { op: 'command'; key: string; allow: boolean }
  | { op: 'reassign'; note: string; to: string }
  | { op: 'answer'; note: string; text: string }
  | { op: 'decline-asset'; id: string; why?: string }
  | { op: 'try-suggestion'; note: string }
  | { op: 'keep-suggestion'; note: string }
  | { op: 'dismiss-suggestion'; note: string; why?: string }
  | { op: 'confirm-said' }
  | { op: 'forget-agent'; agent: string }
  | { op: 'peaks'; cut: string }
  | { op: 'hold'; t: number }
  | { op: 'showing'; file: string | null }
  | { op: 'rhythm'; cut?: string }
  | { op: 'reveal' }
  | { op: 'save-cut'; file: string; name: string }
  | { op: 'export-cut'; cut: 'working' | 'approved' }
  | { op: 'export-stop' }
  | { op: 'add-clips' }
  | { op: 'add-own'; paths?: string[]; need?: string }
  | { op: 'add-own-bytes'; name: string; bytes: Uint8Array; need?: string }
  | { op: 'inbox' }
  | { op: 'drop-need'; id: string }
  | { op: 'music' }
  | { op: 'no-music' }
  | { op: 'transcript'; source: string }
  | { op: 'codex-check' }
  | { op: 'codex-start'; text?: string }
  | { op: 'codex-stop' }
  | { op: 'claude-check' }
  | { op: 'claude-start'; text?: string }
  | { op: 'chat-open'; agent: string }
  | { op: 'chat-say'; agent: string; text: string }

async function act(id: string, a: Act): Promise<unknown> {
  const p = byId(id)
  if (!p) throw new Error('That production is no longer open.')
  lastUsed = id
  switch (a.op) {
    case 'configure': {
      const done = p.configure(a)
      retitle(p)
      return done
    }
    case 'plan':
      return p.setPlan(a.plan)
    case 'stage':
      return p.setStage(a)
    case 'change': {
      const { op: _op, ...b } = a
      return p.addChange(b)
    }
    case 'change-edit':
      return p.editChange(a.id, a)
    case 'change-remove':
      return p.removeChange(a.id)
    case 'submit':
      return p.submit(a.ids, a.to)
    case 'approve-scene':
      return p.approveScene(a.id, a.hash)
    case 'approve-cut': {
      const key = typeof a.key === 'string' ? a.key : undefined
      const n = p.approveCut(key)
      // the bots' Bot Chats say where the film stands
      if (n && filmChats) void filmChats.approved(p, key ?? String(Date.now()), n)
      return n
    }
    case 'save-pass':
      return p.savePass(a.name)
    case 'approve-asset':
      return p.approveAsset(a.id)
    case 'command':
      // only the person answers, here in Studio's window: an agent can't allow its own command
      return p.answerCommand(String(a.key), a.allow === true)
    case 'reassign':
      return p.reassign(a.note, a.to)
    case 'decline-asset':
      return p.declineAsset(String(a.id), typeof a.why === 'string' ? a.why.slice(0, 2000) : undefined)
    case 'try-suggestion':
      return p.trySuggestion(String(a.note))
    case 'keep-suggestion':
      return p.keepSuggestion(String(a.note))
    case 'dismiss-suggestion':
      return p.dismissSuggestion(String(a.note), typeof a.why === 'string' ? a.why.slice(0, 2000) : undefined)
    case 'confirm-said':
      return p.confirmSaid()
    case 'answer':
      return p.answerNote(String(a.note), String(a.text ?? ''))
    case 'forget-agent': {
      // forgetting the Codex Studio started stops it too
      const agent = p.agentById(a.agent)
      if (agent?.kind === 'codex' && agent.sessionId && savedThread(p.data)?.key === agent.sessionId) codex?.stop(p.id)
      if (agent?.kind === 'claude-code' && agent.sessionId && savedClaude(p.data)?.key === agent.sessionId) claude?.stop(p.id)
      return p.forget(a.agent)
    }
    case 'codex-check':
      return codex ? codex.availability() : { ok: false, why: 'Conduit Studio is off' }
    case 'codex-start': {
      if (!codex) return { ok: false, why: 'Conduit Studio is off' }
      const r = await codex.start(asCodexProduction(p), String(a.text ?? '').slice(0, 4000))
      p.changed()
      return r
    }
    case 'claude-check':
      return claude ? claude.availability() : { ok: false, why: 'Conduit Studio is off' }
    case 'claude-start': {
      if (!claude) return { ok: false, why: 'Conduit Studio is off' }
      const r = await claude.start(asCodexProduction(p), String(a.text ?? '').slice(0, 4000))
      p.changed()
      return r
    }
    case 'chat-open': {
      // the Room opens on a bot: its chat for this film (made the first time; on a gateway that owns its sessions the handoff goes in as a hidden first turn), as Conduit's own chat page
      const agent = p.agentById(String(a.agent))
      if (!agent) throw new Error('That agent left this production.')
      if (!filmChats) throw new Error('Conduit Studio is off')
      // a dashboard Conduit has left can't show the chat: say so (with Try again) instead of a blank page
      if (agent.kind === 'hermes' && agent.host && !hermesHosts.hosts().includes(agent.host))
        throw new Error(`${agent.name}’s Hermes isn’t connected in Conduit right now. Open its dashboard, then try again.`)
      const { chat } = await filmChats.ensure(p, agent)
      const url = chatPage({ id: chat, host: agent.host!, profile: agent.profile || 'default', title: agent.chatName ?? filmChatTitle(p.title), author: agent.name, studio: true })
      if (!url) throw new Error('Conduit’s chats aren’t open on this computer right now.')
      return { url }
    }
    case 'chat-say':
      // the person's words to an agent Studio runs, in the Room's conversation with it
      return p.chatSay(String(a.agent), String(a.text ?? ''))
    case 'codex-stop':
      codex?.stop(p.id)
      p.changed()
      return { ok: true }
    case 'peaks':
      return p.peaksOf(a.cut)
    case 'hold':
      return p.holdFrame(a.t)
    case 'showing':
      return p.showing(a.file)
    case 'rhythm':
      return p.rhythmFrames(a.cut)
    case 'reveal':
      return shell.openPath(p.folder)
    case 'export-cut': {
      // the Cut made again at full quality, saved where the person picks; the view shows how far it is
      const kind = a.cut === 'approved' ? 'approved' : 'working'
      const refused = p.exportRefusal(kind)
      if (refused) throw new Error(refused)
      if (!studioWindow) return null
      const r = await dialog.showSaveDialog(studioWindow, {
        defaultPath: join(videosDir(), cutCopyName(p.title, kind === 'approved' ? t('Approved Cut') : t('Working Cut'), new Date())),
        filters: [{ name: t('Video'), extensions: ['mp4'] }]
      })
      if (r.canceled || !r.filePath) return null
      void p.exportCut(kind, r.filePath).catch(e => p.log(`Export failed: ${(e as Error).message}`))
      return { started: r.filePath }
    }
    case 'export-stop':
      return p.cancelExport()
    case 'save-cut': {
      // a copy of the Cut the person is watching, as Studio plays it, wherever they pick
      const from = p.cutFileFor(String(a.file))
      if (!from) throw new Error(t('That Cut was made again since. Save the one showing now.'))
      if (!studioWindow) return null
      const r = await dialog.showSaveDialog(studioWindow, {
        defaultPath: join(videosDir(), cutCopyName(p.title, String(a.name ?? ''), new Date())),
        filters: [{ name: t('Video'), extensions: ['mp4'] }]
      })
      if (r.canceled || !r.filePath) return null
      await copyFile(from, r.filePath)
      return { saved: r.filePath }
    }
    case 'add-clips': {
      if (!studioWindow) return null
      const r = await dialog.showOpenDialog(studioWindow, { defaultPath: p.folder, properties: ['openFile', 'multiSelections'], filters: [{ name: t('Video clips'), extensions: ['mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi'] }] })
      return r.canceled ? null : p.addClips(r.filePaths)
    }
    case 'add-own': {
      // the person's own files: dropped on the window (their paths come from the drop) or picked here
      let paths = Array.isArray(a.paths) ? a.paths.filter((x): x is string => typeof x === 'string') : null
      if (!paths) {
        if (!studioWindow) return null
        // one file of the kind asked for fills a need
        const need = typeof a.need === 'string' ? p.needs().find(n => n.id === a.need && !n.filled && !n.dropped) : undefined
        const r = await dialog.showOpenDialog(studioWindow, {
          properties: need ? ['openFile'] : ['openFile', 'multiSelections'],
          filters: [need ? { name: need.kind === 'video' ? t('Clips') : need.kind === 'audio' ? t('Sounds') : t('Stills'), extensions: NEED_FILE[need.kind] } : { name: t('Stills, clips and sounds'), extensions: Object.values(NEED_FILE).flat() }]
        })
        if (r.canceled) return null
        paths = r.filePaths
      }
      const added: string[] = []
      const failed: string[] = []
      if (!a.need && paths.length > 50) failed.push(t('{n} more were left out; add up to 50 at a time.', { n: paths.length - 50 }))
      for (const f of paths.slice(0, 50)) {
        try {
          added.push((await p.addOwn(f, { need: typeof a.need === 'string' ? a.need : undefined })).id)
        } catch (e) {
          failed.push(`${basename(f)}: ${(e as Error).message}`)
        }
        // one file fills a need
        if (a.need) break
      }
      if (!added.length && failed.length) throw new Error(failed.join('\n'))
      return { added, ...(failed.length ? { failed } : {}) }
    }
    case 'add-own-bytes':
      return { added: [(await p.addOwnBytes(String(a.name), a.bytes, { need: typeof a.need === 'string' ? a.need : undefined })).id] }
    case 'inbox':
      return shell.openPath(p.inbox())
    case 'drop-need':
      return p.dropNeed(String(a.id))
    case 'music': {
      if (!studioWindow) return null
      const r = await dialog.showOpenDialog(studioWindow, { defaultPath: p.folder, properties: ['openFile'], filters: [{ name: t('Music'), extensions: ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac'] }] })
      return r.canceled ? null : p.setMusic(r.filePaths[0])
    }
    case 'no-music':
      return p.setMusic(null)
    case 'transcript':
      // a transcript that can't be read says why in the window, never "Reading the transcript…" for good
      return p.transcript(a.source, undefined, { files: true, by: '' }).segments
  }
}

let starting: Promise<void> | null = null
let repokeTimer: ReturnType<typeof setInterval> | null = null
let ipcReady = false

/** Starts Studio's server and services; only while the opt-in is on (Settings › Browser & this computer). */
export function startStudio(): Promise<void> {
  return (starting ??= (async () => {
    const s = new StudioServer({ byId, forAgent, start: startProduction, byTitle, startRemote })
    await s.start([endpointFile(), homeEndpointFile()])
    server = s
    relay = new HermesRelay({
      hosts: () => hermesHosts.hosts(),
      link: host => hermesHosts.link(host),
      computer: () => {
        const me = pcControlState()
        return { id: me.id, name: me.shownName, platform: me.platform }
      },
      // a call that was already running when Studio went off is refused, not run against a reopened production
      call: (name, args, info) => {
        if (server !== s) return Promise.reject(new Error('Conduit Studio is off on this computer'))
        return s.callFor(name, args, info)
      },
      incoming: () => join(dataDir(), 'incoming')
    })
    relay.start()
    filmChats = new FilmChats({ link: host => hermesHosts.link(host) })
    codex = new CodexHost({
      mcp: (productionId, key) => {
        const entry = (mcpConfig(productionId) as { mcpServers: Record<string, { command: string; args: string[]; env: Record<string, string> }> }).mcpServers['conduit-studio']
        return { ...entry, env: { ...entry.env, STUDIO_AGENT_KIND: 'codex', STUDIO_AGENT_NAME: 'Codex', STUDIO_SESSION_ID: key } }
      }
    })
    claude = new ClaudeHost({
      mcp: (productionId, key) => {
        const entry = (mcpConfig(productionId) as { mcpServers: Record<string, { command: string; args: string[]; env: Record<string, string> }> }).mcpServers['conduit-studio']
        return { ...entry, env: { ...entry.env, STUDIO_AGENT_KIND: 'claude-code', STUDIO_AGENT_NAME: 'Claude', STUDIO_SESSION_ID: key } }
      }
    })
    void findTools()
    probeNode(true)
    // a note nobody opened in two minutes gets one more poke while its agent sits idle
    repokeTimer = setInterval(() => {
      for (const p of productions.values()) void p.repoke().catch(() => {})
    }, 30_000)
    repokeTimer.unref()
    registerStudioIpc()
  })().catch(e => {
    starting = null
    throw e
  }))
}

/** Turns Studio off: its window closes, productions save, the server stops and agents' bridges find Conduit away. */
export async function stopStudio(): Promise<void> {
  await starting?.catch(() => {})
  starting = null
  if (studioWindow && !studioWindow.isDestroyed()) studioWindow.close()
  for (const p of productions.values()) p.close()
  productions.clear()
  if (repokeTimer) clearInterval(repokeTimer)
  repokeTimer = null
  probeNode(false)
  relay?.stop()
  relay = null
  filmChats = null
  codex?.stop()
  codex = null
  claude?.stop()
  claude = null
  server?.stop()
  server = null
  rmSync(endpointFile(), { force: true })
  // another Conduit (another user data folder) may have written the home copy since
  try {
    if ((JSON.parse(readFileSync(homeEndpointFile(), 'utf8')) as { pid?: number }).pid === process.pid) rmSync(homeEndpointFile(), { force: true })
  } catch {
    // gone already, or not ours to read
  }
}

/** The Studio window's tip asks for Settings, on the switch that turns Studio off. */
export function onStudioAsksSettings(go: () => void): void {
  ipcMain.on(STUDIO_IPC.settings, e => {
    if (studioWindow && e.sender === studioWindow.webContents) go()
  })
}

function registerStudioIpc(): void {
  if (ipcReady) return
  ipcReady = true
  // registered once; while Studio is off there is no window to ask, and each answers nothing
  const live = (e: IpcMainInvokeEvent) => !!server && fromStudio(e)
  ipcMain.handle(STUDIO_IPC.list, e => (live(e) ? readRegistry().map(card) : []))
  // a poster as a data address: Home shows productions that aren't open, which have no address on Studio's server
  ipcMain.handle(STUDIO_IPC.poster, (e, id: string) => {
    const r = live(e) ? readRegistry().find(x => x.id === id) : undefined
    if (!r) return null
    try {
      return `data:image/jpeg;base64,${readFileSync(join(r.folder, DATA_DIR, POSTER)).toString('base64')}`
    } catch {
      return null
    }
  })
  ipcMain.handle(STUDIO_IPC.openFolder, async e => {
    if (!live(e) || !studioWindow) return null
    const r = await dialog.showOpenDialog(studioWindow, { properties: ['openDirectory', 'createDirectory'] })
    if (r.canceled || !r.filePaths[0]) return null
    return openProduction(r.filePaths[0]).id
  })
  ipcMain.handle(STUDIO_IPC.open, (e, id: string) => {
    const p = live(e) ? byId(id) : undefined
    // opened from Home: it moves to the top, so Home leads with what the person last worked on
    if (p) remember(p)
    return p?.id ?? null
  })
  ipcMain.handle(STUDIO_IPC.forget, (e, id: string) => {
    if (!live(e)) return
    // a Codex Studio started for it stops too; its thread stays in the folder for a later resume
    codex?.stop(id)
    claude?.stop(id)
    productions.get(id)?.close()
    productions.delete(id)
    const all = readRegistry()
    for (const r of all) if (r.id === id) forgetGlance(r.folder)
    writeRegistry(all.filter(x => x.id !== id))
  })
  ipcMain.handle(STUDIO_IPC.view, (e, id: string) => (live(e) ? view(id) : null))
  ipcMain.handle(STUDIO_IPC.act, async (e, id: string, a: Act) => {
    if (!live(e)) return { error: 'no' }
    try {
      return { ok: (await act(id, a)) ?? null }
    } catch (err) {
      return { error: String((err as Error).message) }
    }
  })
  ipcMain.handle(STUDIO_IPC.language, e => (live(e) ? resolvedLanguage() : 'en'))
  // one config for every production, added once: the agent picks the production when it joins
  // each copy looks for Node again, so a Node removed or switched since Studio started isn't handed out
  ipcMain.handle(STUDIO_IPC.mcpConfig, async e => {
    if (!live(e)) return null
    probeNode(true)
    await nodeProbe
    return JSON.stringify(mcpConfig(), null, 2)
  })
  app.on('before-quit', () => {
    for (const p of productions.values()) p.close()
    server?.stop()
  })
}
