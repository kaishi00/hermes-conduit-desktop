import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { constants } from 'node:fs'
import { access } from 'node:fs/promises'
import { join } from 'node:path'
import { macWidgetTTL, type MacWidgetPageLink, type MacWidgetResult } from '../shared/macWidgetPages'

interface WidgetScope { host: string; profile: string }
interface PageRow { id: string; title: string; updated_at?: number }
type Run = (command: 'replace' | 'clear', body?: string) => Promise<boolean>

const same = (one: WidgetScope | null, two: WidgetScope | null) =>
  one?.host === two?.host && one?.profile === two?.profile

function cleanTitle(value: unknown): string {
  if (typeof value !== 'string') return ''
  let result = ''
  let bytes = 0
  for (const char of value.replace(/[\p{Cc}\p{Cf}\p{Cs}]+/gu, ' ').trim()) {
    bytes += Buffer.byteLength(char)
    if (bytes > 240) break
    result += char
  }
  return result.trim()
}

function pages(raw: unknown): PageRow[] | null {
  if (!raw || typeof raw !== 'object' || !('pages' in raw) || !Array.isArray(raw.pages)) return null
  if ('ok' in raw && raw.ok === false) return null
  const seen = new Set<string>()
  const rows: PageRow[] = []
  for (const one of raw.pages.slice(0, 1_000)) {
    if (!one || typeof one !== 'object' || !('id' in one) || typeof one.id !== 'string'
      || !/^[a-z0-9-]{3,64}$/.test(one.id) || seen.has(one.id)) continue
    const title = 'title' in one ? cleanTitle(one.title) : ''
    if (!title) continue
    seen.add(one.id)
    const updated_at = 'updated_at' in one && typeof one.updated_at === 'number' && Number.isFinite(one.updated_at)
      ? Math.max(0, one.updated_at) : 0
    rows.push({ id: one.id, title, updated_at })
  }
  return rows.sort((a, b) => (b.updated_at ?? 0) - (a.updated_at ?? 0)).slice(0, 20)
}

/** Only the main process owns host/page identity. Widget references name a
 * bounded snapshot generation and expire; never route across a scope change. */
export class MacWidgetPages {
  private scope: WidgetScope | null = null
  private epoch = 0
  private ids = new Map<string, string>()
  private current: { generation: string; capturedAt: number; expiresAt: number } | null = null
  private queue = Promise.resolve(true)

  constructor(private run: Run, private now: () => number = Date.now) {}

  setScope(next: WidgetScope | null): void {
    if (same(this.scope, next)) return
    this.scope = next
    // Fence immediately, then serialize disk removal behind any active
    // writer. An in-flight read is discarded even when returning to an old scope.
    this.forget()
    void this.serial(() => this.run('clear'))
  }

  async clear(): Promise<MacWidgetResult> {
    this.forget()
    return await this.serial(() => this.run('clear')) ? 'cleared' : 'unavailable'
  }

  async publish(confirm: (scope: WidgetScope) => Promise<boolean>, fetch: (scope: WidgetScope) => Promise<unknown>): Promise<MacWidgetResult> {
    const scope = this.scope
    if (!scope) return 'unavailable'
    const epoch = ++this.epoch
    if (!await confirm(scope)) return 'cancelled'
    if (!this.isCurrent(epoch, scope)) return 'unavailable'
    const raw = await fetch(scope).catch(() => null)
    const rows = pages(raw)
    if (!this.isCurrent(epoch, scope)) return 'unavailable'
    if (!rows) return 'failed'
    let result: MacWidgetResult = 'unavailable'
    await this.serial(async () => {
      if (!this.isCurrent(epoch, scope)) return false
      const generation = randomUUID()
      const capturedAt = this.now()
      const nextIDs = new Map<string, string>()
      const names = rows.map(row => {
        const opaque = this.ids.get(row.id) ?? randomUUID()
        nextIDs.set(row.id, opaque)
        return { id: opaque, title: row.title, updatedAt: Math.min(capturedAt, (row.updated_at ?? 0) * 1_000) }
      })
      const wrote = await this.run('replace', JSON.stringify({ version: 1, generation, capturedAt, pages: names }))
      if (!wrote) return false
      if (!this.isCurrent(epoch, scope)) {
        // The latest scope owns the next write; no intermediate mapping
        // admits a stale tap even while its system cache is being removed.
        this.current = null
        this.ids.clear()
        return this.run('clear')
      }
      this.ids = nextIDs
      this.current = { generation, capturedAt, expiresAt: capturedAt + macWidgetTTL }
      result = 'published'
      return true
    })
    return result
  }

  resolve(link: MacWidgetPageLink): string | null {
    const now = this.now()
    if (!this.current || now < this.current.capturedAt || this.current.expiresAt <= now || link.generation !== this.current.generation || !link.page) return null
    return [...this.ids].find(([, uuid]) => uuid === link.page)?.[0] ?? null
  }

  private isCurrent(epoch: number, scope: WidgetScope): boolean {
    return this.epoch === epoch && same(this.scope, scope)
  }

  private forget(): void {
    this.epoch++
    this.ids.clear()
    this.current = null
  }

  private serial(run: () => Promise<boolean>): Promise<boolean> {
    this.queue = this.queue.then(run).catch(() => false)
    return this.queue
  }
}

export const macWidgetHelperPath = (resources: string) =>
  join(resources, 'ConduitMacWidgets.app', 'Contents', 'MacOS', 'ConduitMacWidgets')

export async function canRunMacWidgetHelper(path: string, platform = process.platform): Promise<boolean> {
  if (platform !== 'darwin') return false
  return access(path, constants.X_OK).then(() => true, () => false)
}

export async function runMacWidgetHelper(path: string, command: 'replace' | 'clear', body?: string): Promise<boolean> {
  if (!await canRunMacWidgetHelper(path)) return false
  return new Promise(resolve => {
    const child = execFile(path, [command === 'replace' ? '--replace-live-pages' : '--clear-live-pages'],
      { maxBuffer: 1_024, timeout: 7_000 }, error => resolve(!error))
    child.stdin?.on('error', () => undefined)
    child.stdin?.end(body)
  })
}
