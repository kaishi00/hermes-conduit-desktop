/**
 * The Plan's pages: the film written down (Start here, the script, the characters and look, the decisions), so a new
 * agent can walk in, read them and know what's going on. Each page is a Markdown file in the production's Plan
 * folder, readable and editable outside Studio; Studio keeps earlier versions of each (who changed it, when) under
 * .conduit-studio, and keeps a "where it stands" part of Start here up to date itself, between two markers.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { PlanPage } from '../../shared/studio'
import { PAGE_STARTERS, START_HERE } from '../../shared/studio'

export const PLAN_DIR = 'Plan'
/** Most a page may hold, in characters. */
export const MAX_PAGE = 100_000
/** Earlier versions kept of each page. */
export const MAX_VERSIONS = 40
const MAX_PAGES = 60
/** A save refused because the page changed since the writer read it (the window keeps their words). */
export const PAGE_CHANGED = 'This page changed while you were editing it.'
/** A film whose folder was removed outside Studio: writers refuse rather than make the folder again. */
export const FOLDER_GONE = 'This film’s folder is gone; nothing more can be saved in it.'

/** The lines around the part of Start here Studio writes; what's between them is replaced at each update. */
export const FACTS_OPEN = '<!-- Studio keeps this part up to date from the production. Edits here are replaced. -->'
export const FACTS_CLOSE = '<!-- end of the part Studio keeps -->'

export interface PageVersion {
  at: number
  by: string
  text: string
}

/** Why a page name can't be a file name here, if it can't. */
export function pageNameProblem(name: string): string | null {
  if (!name) return 'name the page, e.g. "Script"'
  if (name.length > 60) return 'a page name is at most 60 characters'
  if (/[<>:"/\\|?*\u0000-\u001f]/.test(name) || /^\.|\.$|^\s|\s$/.test(name)) return 'a page name can’t hold < > : " / \\ | ? * or start or end with a dot or a space'
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(name)) return `“${name}” can’t be a file name on Windows`
  return null
}

/** The page's text without the part Studio keeps (and the blank line after it); left whole unless both markers are there. */
export function withoutFacts(text: string): string {
  const a = text.indexOf(FACTS_OPEN)
  const z = a < 0 ? -1 : text.indexOf(FACTS_CLOSE, a)
  if (z < 0) return text
  return (text.slice(0, a) + text.slice(z + FACTS_CLOSE.length).replace(/^\s*\n/, '')).replace(/^\s+/, '')
}

/** Start here as written to disk: the part Studio keeps on top, then the page. */
export function withFacts(text: string, facts: string[]): string {
  const body = withoutFacts(text)
  if (!facts.length) return body
  return `${FACTS_OPEN}\n## Where it stands\n\n${facts.map(f => `- ${f}`).join('\n')}\n${FACTS_CLOSE}\n\n${body}`
}

const isStart = (name: string) => name.trim().toLowerCase() === START_HERE.toLowerCase()

const slug = (name: string) => createHash('sha1').update(name.toLowerCase()).digest('hex').slice(0, 12)

/** How a page's name is matched: trimmed, without a trailing .md, any case (Pages.find, and the mirror's local-page check). */
export const pageNameKey = (name: string): string => name.trim().replace(/\.md$/i, '').toLowerCase()

/** A production's Plan folder: its pages on disk and their versions. */
export class Pages {
  private readonly dir: string
  private readonly versionsDir: string
  constructor(
    folder: string,
    private readonly data: string,
    private readonly now: () => number
  ) {
    this.dir = join(folder, PLAN_DIR)
    this.versionsDir = join(data, 'pages')
  }

  get folder(): string {
    return this.dir
  }

  private file(name: string): string {
    return join(this.dir, `${name}.md`)
  }

  /** The page names there now, Start here first, then the starters, then the rest by name. */
  names(): string[] {
    let files: string[] = []
    try {
      files = readdirSync(this.dir).filter(f => f.toLowerCase().endsWith('.md') && !pageNameProblem(f.slice(0, -3)))
    } catch {
      return []
    }
    const names = files.map(f => f.slice(0, -3)).slice(0, MAX_PAGES)
    const rank = (n: string) => {
      const i = PAGE_STARTERS.findIndex(s => s.toLowerCase() === n.toLowerCase())
      return i < 0 ? PAGE_STARTERS.length : i
    }
    return names.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
  }

  /** The name a page goes by here, matched without regard to case ("start here" is Start here). */
  find(name: string): string | undefined {
    const n = pageNameKey(name)
    return this.names().find(x => x.toLowerCase() === n)
  }

  /** A page's text as it is on disk (the part Studio keeps left out), or null when there's no such page. */
  read(name: string): string | null {
    try {
      const text = readFileSync(this.file(name), 'utf8')
      // only Start here has a part Studio keeps; another page holding the markers keeps every word
      return isStart(name) ? withoutFacts(text) : text
    } catch {
      return null
    }
  }

  edited(name: string): number {
    try {
      return statSync(this.file(name)).mtimeMs
    } catch {
      return 0
    }
  }

  versions(name: string): PageVersion[] {
    try {
      const j = JSON.parse(readFileSync(join(this.versionsDir, `${slug(name)}.json`), 'utf8')) as { versions?: PageVersion[] }
      return Array.isArray(j.versions) ? j.versions.filter(v => v && typeof v.text === 'string' && typeof v.at === 'number') : []
    } catch {
      return []
    }
  }

  private keep(name: string, by: string, text: string): void {
    if (!existsSync(this.data)) throw new Error(FOLDER_GONE)
    const all = this.versions(name)
    if (all[0]?.text === text) return
    const next = [{ at: this.now(), by, text }, ...all].slice(0, MAX_VERSIONS)
    mkdirSync(this.versionsDir, { recursive: true })
    const f = join(this.versionsDir, `${slug(name)}.json`)
    writeFileSync(f + '.tmp', JSON.stringify({ name, versions: next }))
    renameSync(f + '.tmp', f)
  }

  /**
   * Writes a page (the whole text) and keeps it as the newest version. `base`, when given, is the text the writer
   * started from: a page that reads otherwise now is refused, so nobody's edit is lost under someone else's.
   */
  write(rawName: string, text: string, by: string, o: { facts?: string[]; base?: string } = {}): { name: string; created: boolean } {
    if (!existsSync(this.data)) throw new Error(FOLDER_GONE)
    const name = this.find(rawName) ?? rawName.trim().replace(/\.md$/i, '')
    const problem = pageNameProblem(name)
    if (problem) throw new Error(problem)
    const body = isStart(name) ? withoutFacts(text.replace(/\r\n/g, '\n')) : text.replace(/\r\n/g, '\n')
    if (body.length > MAX_PAGE) throw new Error(`a page holds at most ${MAX_PAGE.toLocaleString('en')} characters; split it into pages`)
    const existed = existsSync(this.file(name))
    if (!existed && this.names().length >= MAX_PAGES) throw new Error(`the Plan holds at most ${MAX_PAGES} pages`)
    const before = this.read(name)
    if (o.base !== undefined && (before ?? '') !== o.base) throw new Error(PAGE_CHANGED)
    // what was on disk before, changed outside Studio, is kept too, so going back can reach it
    if (before !== null && this.versions(name)[0]?.text !== before) this.keep(name, 'edited in the folder', before)
    mkdirSync(this.dir, { recursive: true })
    const f = this.file(name)
    writeFileSync(f + '.tmp', isStart(name) && o.facts ? withFacts(body, o.facts) : body)
    renameSync(f + '.tmp', f)
    this.keep(name, by, body)
    return { name, created: !existed }
  }

  /** Adds to the end of a page (made when there's none), as a new version. */
  append(rawName: string, text: string, by: string, o: { facts?: string[] } = {}): { name: string; created: boolean } {
    const name = this.find(rawName) ?? rawName.trim().replace(/\.md$/i, '')
    const now = this.read(name) ?? ''
    return this.write(name, now ? `${now.trimEnd()}\n\n${text.trim()}\n` : `${text.trim()}\n`, by, o)
  }

  /**
   * A page changed on disk outside Studio (an agent on this computer, or the person in an editor) becomes a version,
   * so the page's history holds it. Returns the pages it kept.
   */
  notice(): string[] {
    const kept: string[] = []
    for (const name of this.names()) {
      const now = this.read(name)
      if (now === null) continue
      if (this.versions(name)[0]?.text !== now) {
        this.keep(name, 'edited in the folder', now)
        kept.push(name)
      }
    }
    return kept
  }

  /** Brings the part Studio keeps in Start here up to date, when there's a Start here and the part changed. */
  refreshFacts(facts: string[]): boolean {
    const name = this.find(START_HERE)
    if (!name) return false
    const f = this.file(name)
    let now: string
    try {
      now = readFileSync(f, 'utf8')
    } catch {
      return false
    }
    const next = withFacts(now, facts)
    if (next === now) return false
    writeFileSync(f + '.tmp', next)
    renameSync(f + '.tmp', f)
    return true
  }

  /** What the window shows of each page. */
  view(): PlanPage[] {
    return this.names().map(name => {
      const versions = this.versions(name)
      return { name, text: this.read(name) ?? '', edited: this.edited(name), by: versions[0]?.by, versions: versions.map(v => ({ at: v.at, by: v.by })) }
    })
  }
}
