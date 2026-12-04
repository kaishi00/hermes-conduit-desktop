/**
 * A profile's reasoning: what its new chats think at, kept by Hermes at
 * `agent.reasoning_effort` in the profile's config (the same key Hermes'
 * dashboard, its `/reasoning` and the phone write). Settings' Chat model
 * sets it for the open profile, a bot's Model for the bot's profile.
 */
import { readConfig, updateConfig, withValue, type Http } from './profileConfig'

type Row = Record<string, unknown>

export const PROFILE_REASONING_KEY = 'agent.reasoning_effort'

/** Hermes' own default when the profile names no level. */
export const DEFAULT_PROFILE_REASONING = 'medium'

/**
 * The level the profile's chats start on: `agent.reasoning_effort`, then the
 * old top-level `reasoning` the phone once wrote, else Medium. A hand-written
 * `false` or `off` is no reasoning, as Hermes reads it.
 */
export function profileReasoning(config: unknown): string {
  const row = config && typeof config === 'object' ? (config as Row) : {}
  const agent = row.agent && typeof row.agent === 'object' ? (row.agent as Row) : {}
  for (const value of [agent.reasoning_effort, row.reasoning, row.reasoning_effort]) {
    if (value === false) return 'none'
    if (typeof value !== 'string') continue
    const text = value.trim().toLowerCase()
    if (!text) continue
    return text === 'false' || text === 'off' || text === 'disabled' ? 'none' : text
  }
  return DEFAULT_PROFILE_REASONING
}

/** The config with the profile's reasoning set to `level`. */
export const withProfileReasoning = (config: Row, level: string): Row => withValue(config, PROFILE_REASONING_KEY, level)

export async function readProfileReasoning(http: Http, profile: string): Promise<string> {
  return profileReasoning(await readConfig(http, profile))
}

/** Saves the profile's reasoning, in turn with every other config save. */
export async function saveProfileReasoning(http: Http, profile: string, level: string): Promise<void> {
  await updateConfig(http, profile, config => withProfileReasoning(config, level))
}
