import { useState } from 'react'
import { t } from '@shared/i18n'
import { gateway } from '../gateway'
import { useMouseBack } from '../state/mouseBack'
import { formattedJSON, mcpAdded, newMcpDraft, showingJSON, type McpDraft, type McpReach, type McpSignIn } from '../state/mcpAdd'
import { Icon } from './icons'

interface Props {
  profile: string
  /** The bot's shown name, for where it's saved. */
  botTitle: string
  onBack: () => void
  /** Hermes wrote it: the list reads again and tests it. */
  onAdded: (name: string) => void
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

/**
 * Add MCP Server, over the Connectors tab: a server typed in, reached by its
 * address or run as a command on the host, or the whole entry as JSON.
 * Hermes writes it to the profile's config (`mcp.servers.add`) and refuses a
 * name already taken; what it refuses shows here and the page stays open.
 */
export function AddMcpServer({ profile, botTitle, onBack, onAdded }: Props) {
  const [draft, setDraft] = useState<McpDraft>(newMcpDraft)
  const [problem, setProblem] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  useMouseBack(saving ? null : onBack)
  const change = (patch: Partial<McpDraft>) => setDraft(d => ({ ...d, ...patch }))

  const view = (asJSON: boolean) => {
    try {
      setDraft(showingJSON(draft, asJSON))
      setProblem(null)
    } catch (e) {
      setProblem(message(e))
    }
  }

  const save = async () => {
    setProblem(null)
    let added
    try {
      added = mcpAdded(draft)
    } catch (e) {
      setProblem(message(e))
      return
    }
    setSaving(true)
    try {
      await gateway.rpc('mcp.servers.add', { profile, ...added })
      onAdded(added.name)
    } catch (e) {
      setProblem(message(e))
      setSaving(false)
    }
  }

  return (
    <div className="pset">
      <div className="pulse-head">
        <button className="staged-remove" aria-label={t('Back')} title={t('Back')} onClick={onBack} disabled={saving}>
          <Icon name="back" />
        </button>
        <h1>{t('Add MCP Server')}</h1>
        <span className="spacer" />
        <button className="secondary" onClick={onBack} disabled={saving}>
          {t('Cancel')}
        </button>
        <button className="primary" onClick={() => void save()} disabled={saving}>
          {saving ? t('Adding…') : t('Add')}
        </button>
      </div>
      {problem ? <p className="error-text">{problem}</p> : null}

      <section className="pset-section">
        <h2>{t('Name')}</h2>
        <div className="segmented" role="group" aria-label={t('Edit as')}>
          <button aria-pressed={!draft.asJSON} onClick={() => view(false)} disabled={saving}>
            {t('Settings')}
          </button>
          <button aria-pressed={draft.asJSON} onClick={() => view(true)} disabled={saving}>
            JSON
          </button>
        </div>
        <input className="pset-note" value={draft.name} autoFocus spellCheck={false} placeholder={t('Name')} aria-label={t('Name')} onChange={e => change({ name: e.target.value })} />
        <p className="meta">{t('Saved to {profile}’s config on your host. Changes apply to new sessions.', { profile: botTitle })}</p>
      </section>

      {draft.asJSON ? (
        <section className="pset-section">
          <h2>JSON</h2>
          <textarea className="pset-note mcp-json" rows={12} value={draft.json} spellCheck={false} aria-label="JSON" onChange={e => change({ json: e.target.value })} />
          <div className="pset-actions">
            <button
              className="secondary"
              disabled={saving}
              onClick={() => {
                try {
                  setDraft(formattedJSON(draft))
                  setProblem(null)
                } catch (e) {
                  setProblem(message(e))
                }
              }}
            >
              {t('Format')}
            </button>
          </div>
          <p className="meta">{t('Headers here are saved in the config as written. For a token Hermes keeps in .env, use Settings.')}</p>
        </section>
      ) : (
        <>
          <section className="pset-section">
            <h2>{t('Runs')}</h2>
            <div className="segmented" role="group" aria-label={t('Reached by')}>
              {(['address', 'command'] as McpReach[]).map(reach => (
                <button key={reach} aria-pressed={draft.reach === reach} onClick={() => change({ reach })} disabled={saving}>
                  {reach === 'address' ? t('Address') : t('Command')}
                </button>
              ))}
            </div>
            <p className="meta">{draft.reach === 'address' ? t('A server online, reached by its address (HTTP or SSE).') : t('A program Hermes starts on your host (stdio).')}</p>
          </section>
          {draft.reach === 'address' ? (
            <>
              <section className="pset-section">
                <h2>{t('Address')}</h2>
                <input className="pset-note" value={draft.url} spellCheck={false} placeholder="https://example.com/mcp" aria-label={t('Address')} onChange={e => change({ url: e.target.value })} />
              </section>
              <section className="pset-section">
                <h2>{t('Sign-in')}</h2>
                <div className="segmented" role="group" aria-label={t('Sign-in')}>
                  {(['none', 'token'] as McpSignIn[]).map(signIn => (
                    <button key={signIn} aria-pressed={draft.signIn === signIn} onClick={() => change({ signIn })} disabled={saving}>
                      {signIn === 'none' ? t('None') : t('Token')}
                    </button>
                  ))}
                </div>
                {draft.signIn === 'token' ? (
                  <>
                    <input className="pset-note" type="password" value={draft.token} spellCheck={false} placeholder={t('Token')} aria-label={t('Token')} onChange={e => change({ token: e.target.value })} />
                    <p className="meta">{t('Sent as a bearer token. Hermes keeps it in .env on your host; it isn’t shown again.')}</p>
                  </>
                ) : null}
              </section>
            </>
          ) : (
            <>
              <section className="pset-section">
                <h2>{t('Command')}</h2>
                <input className="pset-note" value={draft.command} spellCheck={false} placeholder="npx" aria-label={t('Command')} onChange={e => change({ command: e.target.value })} />
              </section>
              <section className="pset-section">
                <h2>{t('Arguments')}</h2>
                <textarea className="pset-note mcp-json" rows={4} value={draft.args} spellCheck={false} aria-label={t('Arguments')} onChange={e => change({ args: e.target.value })} />
                <p className="meta">{t('One per line. Add env and the rest in JSON.')}</p>
              </section>
            </>
          )}
        </>
      )}
    </div>
  )
}
