/**
 * A new chat's session made ahead, while it's still a draft, so its context
 * ring has the baseline before anything is sent: Hermes builds a new
 * session's agent right after `session.create`, and from then its
 * `session.context_breakdown` counts the system prompt and tools against the
 * model's window. The phone makes a New Chat's session as it opens, and
 * Hermes' own desktop opens one "just to paint the composer".
 *
 * The chat's first send takes it when it was made with the same create
 * params; one made for other params (a model picked since, another folder)
 * is closed, and the send makes its own as before. Only on `hermes
 * dashboard`, where a session with nothing sent in it writes no row and
 * idle ones are trimmed; the session authority stores a row at create.
 */
export interface PreparedCreate {
  session_id: string
}

type Rpc = (method: string, params: Record<string, unknown>) => Promise<unknown>

/** The create params as one comparable string, whatever order they were set in. */
export const preparedKey = (params: Record<string, unknown>): string => JSON.stringify(params, Object.keys(params).sort())

export class PreparedSession<T extends PreparedCreate> {
  private entry: { key: string; profile: unknown; run: Promise<T | null>; sid: string | null } | null = null

  constructor(private readonly rpc: Rpc) {}

  /** The params key of the session held, made or on its way. */
  get key(): string | null {
    return this.entry?.key ?? null
  }

  /** The held session's id once Hermes made it. */
  get sid(): string | null {
    return this.entry?.sid ?? null
  }

  /** Makes one for these params, closing one held for others; `onMade` gets its id if it's still the one held. */
  prepare(params: Record<string, unknown>, onMade: (sid: string) => void): void {
    const key = preparedKey(params)
    if (this.entry?.key === key) return
    this.drop()
    const run = (this.rpc('session.create', params) as Promise<T | null | undefined>).then(
      made => (made && typeof made.session_id === 'string' ? made : null),
      () => null
    )
    const entry = { key, profile: params.profile, run, sid: null as string | null }
    this.entry = entry
    void run.then(made => {
      if (!made || this.entry !== entry) return
      entry.sid = made.session_id
      onMade(made.session_id)
    })
  }

  /** The held session's create for a send with these params, or null (one held for other params is closed). */
  take(key: string): Promise<T | null> | null {
    const entry = this.entry
    this.entry = null
    if (!entry) return null
    if (entry.key === key) return entry.run
    this.close(entry)
    return null
  }

  /** Closes the held session (the draft left the screen). */
  drop(): void {
    const entry = this.entry
    this.entry = null
    if (entry) this.close(entry)
  }

  /** Lets go without closing: the connection it was made on is gone, and the session with it. */
  forget(): void {
    this.entry = null
  }

  private close(entry: { profile: unknown; run: Promise<T | null> }): void {
    void entry.run.then(made => {
      if (!made) return
      const params: Record<string, unknown> = { session_id: made.session_id }
      if (typeof entry.profile === 'string' && entry.profile) params.profile = entry.profile
      return this.rpc('session.close', params).catch(() => undefined)
    })
  }
}
