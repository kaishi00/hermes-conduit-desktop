/**
 * Introducing a feature where people are, in the chat (Eric, 2026-12-25): a
 * guide shows what it's good for, then where it lives, then only the setup
 * that's missing, and stays with the person to their first success. The
 * phone's DiscoveryGuide.swift has the same rules.
 *
 * A guide offers itself once, in the one-time tips' queue (tips.ts), and is
 * always there again from the chat's menu. It sends nothing, saves nothing on
 * the host by itself and reports nothing anywhere: where someone is in one is
 * kept on this computer.
 */
import type { WorkItem, WorkSnapshot } from './work'
import type { WorkSettings } from './workSettings'

export const GUIDES = ['workstreams'] as const
export type GuideId = (typeof GUIDES)[number]

/** Where someone is in the Workstreams guide. */
export type WorkstreamsStep = 'teaser' | 'where' | 'setup' | 'ask' | 'askAgain' | 'open' | 'done'

export interface GuideProgress {
  step: WorkstreamsStep
  /** The dashboard and the bot it's with. */
  host: string
  bot: string
  /** The bot's work there was before the first try, so only what the try starts counts. */
  known: string[]
  /** It comes up by itself for the next step; not once it was put away. */
  active: boolean
  at: number
}

export const PROGRESS_KEY = 'conduit.discovery'
/** A try left for longer than this doesn't come up by itself again. */
export const PROGRESS_LASTS_MS = 24 * 60 * 60 * 1000
const STEPS: readonly WorkstreamsStep[] = ['teaser', 'where', 'setup', 'ask', 'askAgain', 'open', 'done']

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
/** What this run knows, for a store that refuses. */
let kept: GuideProgress | null | undefined

export function readProgress(now = Date.now(), store?: Store): GuideProgress | null {
  let read: GuideProgress | null = kept ?? null
  try {
    const raw = JSON.parse((store ?? localStorage).getItem(PROGRESS_KEY) ?? 'null') as { workstreams?: Partial<GuideProgress> } | null
    const one = raw?.workstreams
    read =
      one && STEPS.includes(one.step as WorkstreamsStep) && typeof one.bot === 'string' && typeof one.host === 'string'
        ? { step: one.step!, host: one.host, bot: one.bot, known: Array.isArray(one.known) ? one.known.filter(ref => typeof ref === 'string') : [], active: one.active === true, at: Number(one.at) || 0 }
        : null
  } catch {
    // Kept for this run only.
  }
  return read && now - read.at < PROGRESS_LASTS_MS ? read : null
}

export function keepProgress(progress: GuideProgress | null, store?: Store): void {
  kept = progress
  try {
    if (progress) (store ?? localStorage).setItem(PROGRESS_KEY, JSON.stringify({ workstreams: progress }))
    else (store ?? localStorage).removeItem(PROGRESS_KEY)
  } catch {
    // Kept for this run only.
  }
}

/** What the guide has to know of the bot before it offers a step. */
export type WorkReadiness = 'checking' | 'ready' | 'off' | 'plugin' | 'unavailable' | 'unknown'

export const readinessOf = (settings: WorkSettings): WorkReadiness => (settings.unavailable ? 'unavailable' : settings.policy === 'off' ? 'off' : 'ready')

/** Whether the bot has never run a workstream, going by what the host answered; nothing is known before that. */
export const neverUsed = (snapshot: WorkSnapshot | null): boolean =>
  !!snapshot && snapshot.policy !== 'off' && !snapshot.items.length && !snapshot.resolvedCount && !snapshot.sessionIds.length

/** The work a try started: the bot's own workstreams that weren't there before it, in the order they began. */
export function startedSince(items: readonly WorkItem[], known: readonly string[]): WorkItem[] {
  const number = (item: WorkItem) => Number(item.ref.replace(/\D+/g, '')) || 0
  return items.filter(item => item.kind === 'workstream' && !item.fromCall && !known.includes(item.ref)).sort((a, b) => number(a) - number(b))
}

/** The step a try is at, by the work it started. Only ever a later one. */
export function stepFor(progress: GuideProgress, items: readonly WorkItem[]): WorkstreamsStep {
  if (progress.step !== 'ask' && progress.step !== 'askAgain') return progress.step
  const started = startedSince(items, progress.known).length
  return started > 1 ? 'open' : started === 1 ? 'askAgain' : progress.step
}

/** Where a try left midway goes on: by the work it has now, since some may be resolved. */
export function resumeStep(progress: GuideProgress, items: readonly WorkItem[]): WorkstreamsStep {
  if (progress.step !== 'askAgain' && progress.step !== 'open') return progress.step === 'done' ? 'teaser' : progress.step
  const started = startedSince(items, progress.known).length
  return started > 1 ? 'open' : started === 1 ? 'askAgain' : 'ask'
}

/** One of the bot's workstreams is on screen: going back into one the try started was the last thing to learn. */
export function noteWorkOpened(host: string, bot: string, item: Pick<WorkItem, 'ref'>): void {
  const left = readProgress()
  if (!left?.active || left.host !== host || left.bot !== bot || left.known.includes(item.ref)) return
  if (left.step === 'askAgain' || left.step === 'open') keepProgress({ ...left, step: 'done' })
}

type Listener = (id: GuideId) => void
const asked = new Set<Listener>()

/** Opens a guide in the chat on screen: its line in the chat's menu, or a link beside the feature. */
export function askGuide(id: GuideId): void {
  for (const listener of [...asked]) listener(id)
}

export function onGuideAsked(listener: Listener): () => void {
  asked.add(listener)
  return () => {
    asked.delete(listener)
  }
}

export function resetDiscoveryForTests(): void {
  kept = undefined
  asked.clear()
}
