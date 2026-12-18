import { useEffect, useRef, useState } from 'react'
import { t } from '@shared/i18n'
import { researchBrief, researchLinks, RESEARCH_LINKS_MAX, RESEARCH_PLAN_MAX, RESEARCH_QUESTION_MAX, type ResearchInputs } from '../state/researchDraft'
import './researchDraft.css'

/** Drafts a read-only research request. The app does not dispatch or grant tools here. */
export function ResearchDraft({ profile, onClose, onStage }: { profile: string; onClose: () => void; onStage: (brief: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [input, setInput] = useState<ResearchInputs>({
    question: '', plan: t('Find primary sources. Check competing explanations. Summarize evidence and uncertainty.'), links: '', scope: 'web'
  })
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])
  const allowed = researchLinks(input.links)
  const missingLinks = input.scope === 'provided' && !allowed?.length
  const invalidLinks = allowed === null || missingLinks
  const draft = researchBrief(input)
  return (
    <dialog ref={dialog} className="research-draft" aria-labelledby="research-title" onCancel={event => { event.preventDefault(); onClose() }}>
      <form onSubmit={event => { event.preventDefault(); if (draft) onStage(draft) }}>
        <h2 id="research-title">{t('Research')}</h2>
        <p>{t('Review the plan and sources first. Nothing runs until you send the draft in chat.')}</p>
        <p>{t('Profile')} <strong dir="auto">{profile}</strong></p>
        <label>{t('Research question')}
          <textarea autoFocus required rows={3} value={input.question} maxLength={RESEARCH_QUESTION_MAX} onChange={event => setInput({ ...input, question: event.target.value })} />
        </label>
        <label>{t('Research plan')}
          <textarea required rows={3} value={input.plan} maxLength={RESEARCH_PLAN_MAX} onChange={event => setInput({ ...input, plan: event.target.value })} />
        </label>
        <label>{t('Sources')}
          <select value={input.scope} onChange={event => setInput({ ...input, scope: event.target.value === 'provided' ? 'provided' : 'web' })}>
            <option value="web">{t('Public web')}</option>
            <option value="provided">{t('Only the links below')}</option>
          </select>
        </label>
        <label>{t('Source links (up to 8)')}
          <textarea rows={2} value={input.links} maxLength={RESEARCH_LINKS_MAX} aria-invalid={invalidLinks || undefined} aria-describedby={invalidLinks ? 'research-links-error' : undefined} onChange={event => setInput({ ...input, links: event.target.value })} />
        </label>
        {invalidLinks ? <p id="research-links-error" role="alert">{t('Enter the required public HTTPS links, separated by spaces or new lines.')}</p> : null}
        <p>{t('Source scope is an instruction to Hermes, not a tool permission.')}</p>
        {draft ? <details>
          <summary>{t('Preview')} · {t('Sources')} ({allowed?.length ?? 0}/8)</summary>
          <pre dir="auto">{draft}</pre>
        </details> : null}
        <footer>
          <button className="secondary" type="button" onClick={onClose}>{t('Cancel')}</button>
          <button className="primary" type="submit" disabled={!draft}>{t('Open draft')}</button>
        </footer>
      </form>
    </dialog>
  )
}

