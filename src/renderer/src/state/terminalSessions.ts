/** Device-local pointers to Hermes sessions, never terminal contents, titles,
 * credentials, commands or a replacement for the host's authoritative list. */
export type Sessions = Record<'recent' | 'pinned' | 'closed' | 'hidden', string[]>
export type SessionAction = 'visit' | 'pin' | 'unpin' | 'close' | 'hide' | 'forget'
const storageKey = 'conduit.codeSessions'
const fields = ['recent', 'pinned', 'closed', 'hidden'] as const

function clean(input: Partial<Sessions> | null | undefined, allowed?: Set<string>): Sessions {
  const result: Sessions = { recent: [], pinned: [], closed: [], hidden: [] }
  for (const field of fields) {
    const values = input?.[field]
    if (Array.isArray(values)) {
      result[field] = [...new Set(values.filter(id => typeof id === 'string' && id && (!allowed || allowed.has(id))))].slice(0, 64)
    }
  }
  return result
}

function saved(): Record<string, Sessions> {
  const raw = JSON.parse(localStorage.getItem(storageKey) || '{}')
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
}

export function readSessions(scope: string | null): Sessions {
  try {
    return clean(scope ? saved()[scope] : null)
  } catch {
    return clean(null)
  }
}

export function saveSessions(scope: string | null, sessions: Sessions) {
  if (!scope) return
  try {
    const all = saved()
    delete all[scope]
    if (fields.some(key => sessions[key].length)) all[scope] = clean(sessions)
    localStorage.setItem(storageKey, JSON.stringify(Object.fromEntries(Object.entries(all).slice(-30))))
  } catch {
    // Storage may be disabled. Keep the in-memory session controls usable.
  }
}

export function reconcileSessions(state: Sessions, ids: string[]): Sessions {
  const allowed = new Set(ids)
  if (fields.every(key => state[key].every(id => allowed.has(id)))) return state
  return clean(state, allowed)
}

export function updateSession(state: Sessions, id: string, action: SessionAction): Sessions {
  const remove = (ids: string[]) => ids.filter(other => id !== other)
  const first = (ids: string[]) => [id, ...remove(ids)]
  switch (action) {
    case 'visit':
      if (state.recent[0] === id && !state.closed.includes(id) && !state.hidden.includes(id)) return state
      return { ...state, closed: remove(state.closed), hidden: remove(state.hidden), recent: first(state.recent) }
    case 'close':
      return { ...state, closed: first(state.closed), recent: first(state.recent) }
    case 'hide':
      return { ...state, hidden: first(state.hidden), closed: remove(state.closed) }
    case 'pin':
      return { ...state, pinned: first(state.pinned) }
    case 'unpin':
      return { ...state, pinned: remove(state.pinned) }
    case 'forget':
      return { ...state, recent: remove(state.recent), pinned: remove(state.pinned) }
  }
}

export const terminalCommands = ['claude --resume', 'claude --continue', 'tmux ls', 'tmux attach', 'tmux attach -t '] as const

export type Shortcut = { label: string; command: string }
const shortcutsKey = 'conduit.codeShortcuts'

export function singleLine(value: unknown, max = 1024): value is string {
  return typeof value === 'string' && !!value.trim() && value.length <= max &&
    !/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/u.test(value)
}

export function validShortcut(value: unknown): value is Shortcut {
  const item = value as Partial<Shortcut> | null
  return singleLine(item?.label, 80) && singleLine(item?.command)
}

function custom(): Record<string, Shortcut[]> {
  const data = JSON.parse(localStorage.getItem(shortcutsKey) || '{}')
  return data && typeof data === 'object' && !Array.isArray(data) ? data : {}
}

export function readShortcuts(scope: string | null) {
  try {
    const items = scope && custom()[scope]
    return Array.isArray(items) ? items.filter(validShortcut).slice(0, 32) : []
  } catch { return [] }
}

export function saveShortcuts(scope: string | null, items: Shortcut[]) {
  if (!scope || items.length > 32 || !items.every(validShortcut)) return false
  try {
    const data = custom()
    if (items.length) data[scope] = items.map(({ label, command }) => ({ label, command }))
    else delete data[scope]
    localStorage.setItem(shortcutsKey, JSON.stringify(data))
    return true
  } catch { return false }
}
