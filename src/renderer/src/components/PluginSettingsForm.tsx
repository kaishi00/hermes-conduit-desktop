import { useEffect, useState, type ReactNode } from 'react'
import { t } from '@shared/i18n'
import { scoped } from '../state/capabilities'
import { isDirty, parseFields, planSave, type PluginSettingField } from '../state/pluginSettings'
import { Select } from './Select'

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

/**
 * A plugin's own settings in its Plugins row, after the phone's: the fields
 * its manifest declares, saved together, for the bot on screen (each keeps its
 * own). A secret is asked for, written to that profile's `.env`, and never
 * shown or kept here.
 *
 * The plugin's own buttons (Update, Remove) come in as `actions` and share
 * the form's footer row, grouped at its start with Save, the primary action,
 * at its end, so the page ends in one row rather than two stacked ones.
 */
export function PluginSettingsForm({
  pluginKey,
  row,
  profile,
  rpc,
  http,
  onSaved,
  actions
}: {
  pluginKey: string
  row: unknown
  profile: string
  /** The tab's calls, pinned to the dashboard it was drawn for: a save after a switch is refused, not sent to the one now shown. */
  rpc: (method: string, params: Record<string, unknown>) => Promise<unknown>
  http: (method: 'PUT', path: string, body: unknown) => Promise<unknown>
  onSaved: () => void
  /** The plugin's Update and Remove, drawn in the footer row beside Save. */
  actions?: ReactNode
}) {
  const [fields, setFields] = useState<PluginSettingField[]>(() => parseFields(row))
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [note, setNote] = useState<{ text: string; ok: boolean } | null>(null)

  useEffect(() => setFields(parseFields(row)), [row])
  if (!fields.length) return actions ? <PluginActionsRow>{actions}</PluginActionsRow> : null

  const value = (f: PluginSettingField) => draft[f.key] ?? f.initial
  const set = (f: PluginSettingField, raw: string) => {
    setDraft(d => ({ ...d, [f.key]: raw }))
    setNote(null)
  }

  async function save() {
    let plan
    try {
      plan = planSave(fields, draft)
    } catch (e) {
      return setNote({ text: message(e), ok: false })
    }
    if (!Object.keys(plan.values).length && !Object.keys(plan.secrets).length) return
    setSaving(true)
    setNote(null)
    const written: string[] = []
    try {
      for (const [key, v] of Object.entries(plan.secrets).sort(([a], [b]) => a.localeCompare(b))) {
        await http('PUT', scoped('/api/env', profile), { key, value: v, profile })
        written.push(key)
      }
      if (Object.keys(plan.values).length) {
        const answer = (await rpc('plugins.manage', { action: 'settings', key: pluginKey, values: plan.values, profile })) as Record<string, unknown>
        if (answer?.ok !== true) throw new Error(typeof answer?.error === 'string' && answer.error ? answer.error : t('Hermes refused the settings.'))
        if (answer.plugin) setFields(parseFields(answer.plugin))
      }
      setDraft({})
      setNote({ text: t('Saved. The plugin reads its new settings.'), ok: true })
      onSaved()
    } catch (e) {
      // Keys already in `.env` stay there: their fields empty and show as set.
      if (written.length) {
        setFields(list => list.map(f => (f.env && written.includes(f.env) ? { ...f, hasValue: true } : f)))
        setDraft(d => Object.fromEntries(Object.entries(d).filter(([k]) => !fields.some(f => f.key === k && f.env && written.includes(f.env)))))
        setNote({ text: t("The keys were saved, but the other settings weren't: {reason}", { reason: message(e) }), ok: false })
      } else setNote({ text: message(e), ok: false })
    } finally {
      setSaving(false)
    }
  }

  const disabled = saving
  return (
    <div className="plugin-settings">
      <h3>{t('Settings')}</h3>
      {fields.map(f => (
        <div key={f.key} className="plugin-setting">
          {f.kind === 'boolean' ? (
            <label className="plugin-setting-check">
              <input type="checkbox" role="switch" checked={value(f) === 'true'} disabled={disabled} onChange={e => set(f, e.target.checked ? 'true' : 'false')} />
              <FieldTitle field={f} />
            </label>
          ) : (
            <label className="plugin-setting-label">
              <FieldTitle field={f} />
              {f.kind === 'enum' ? (
                <Select value={value(f)} disabled={disabled} onChange={picked => set(f, picked)}>
                  {f.choices.map(c => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </Select>
              ) : f.kind === 'json' ? (
                <textarea className="mono" rows={4} spellCheck={false} value={value(f)} disabled={disabled} onChange={e => set(f, e.target.value)} />
              ) : (
                <input
                  type={f.kind === 'secret' ? 'password' : 'text'}
                  inputMode={f.kind === 'number' ? 'decimal' : undefined}
                  spellCheck={false}
                  autoComplete="off"
                  placeholder={f.kind === 'secret' ? (f.hasValue ? t('Saved. Enter a new one to replace it.') : t('Not set')) : undefined}
                  value={value(f)}
                  disabled={disabled}
                  onChange={e => set(f, e.target.value)}
                />
              )}
            </label>
          )}
          {f.description ? <span className="meta">{f.description}</span> : null}
        </div>
      ))}
      {note ? <p className={note.ok ? 'meta' : 'error-text'}>{note.text}</p> : null}
      <PluginActionsRow>
        {actions}
        <button className="primary plugin-save" disabled={saving || !isDirty(fields, draft)} onClick={() => void save()}>
          {saving ? t('Saving…') : t('Save Settings')}
        </button>
      </PluginActionsRow>
    </div>
  )
}

/** A plugin page's one footer row: the plugin's own buttons grouped at the start, Save (when it has settings) at the end. */
export function PluginActionsRow({ children }: { children: ReactNode }) {
  return <div className="plugin-actions">{children}</div>
}

function FieldTitle({ field }: { field: PluginSettingField }) {
  return (
    <span className="plugin-setting-title">
      {field.label}
      {field.required ? (
        <span className="plugin-setting-required" aria-label={t('Required')}>
          *
        </span>
      ) : null}
    </span>
  )
}
