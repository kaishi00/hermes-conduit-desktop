import {useEffect,useState} from 'react'
import {t} from '@shared/i18n'
import type {OfficeReview} from '../state/officeReviewPackage'
import {HeldButton} from './HeldButton'

export function OfficeReviewEditor({review,name,onDirty}:{review:OfficeReview;name:string;onDirty:(d:boolean)=>void}) {
  const [index,select]=useState(0), [changes,setChanges]=useState(new Map<number,string>())
  const [busy,working]=useState(false),[status,note]=useState('')
  const entry=review.targets[index], value=changes.get(index)??entry?.value??''
  useEffect(()=>onDirty(changes.size>0),[changes,onDirty])
  const change=(next:string) => {setChanges(prev=>{const out=new Map(prev);if(next===entry?.value)out.delete(index);else out.set(index,next);return out});note('')}
  const save=async()=>{
    if(busy||!changes.size)return
    working(true);note('')
    try {
      const bytes=review.copy(changes)
      const saved=await window.conduit.saveBytes(name.replace(/(\.[^.]+)$/,' (edited)$1'),new Uint8Array(bytes).buffer)
      if(saved){setChanges(new Map());note(t('Copy saved. No changes sent to Hermes.'))}
    }catch{note(t("Couldn't save the file. Try again."))}
    finally{working(false)}
  }
  return <section aria-label={t('Review')} className="office-review">
    {!entry && review.summary && <p style={{whiteSpace:'pre-wrap'}}>{review.summary}</p>}
    {!entry && <p>{t('No changes to show.')}</p>}
    {entry && <>
      <label>{t('Select')} <select value={index} onChange={e=>select(Number(e.target.value))} disabled={busy}>
        {review.targets.map((item,i)=><option value={i} key={i}>{changes.has(i)?'● ':''}{item.label}</option>)}
      </select></label>
      <p style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{entry.context}</p>
      {entry.decision?<fieldset disabled={busy}><legend>{t('Review')}</legend>
        <button type="button" className={value==='accept'?'primary':'secondary'} aria-pressed={value==='accept'} onClick={()=>change('accept')}>{t('Apply')}</button>
        <button type="button" className={value==='reject'?'primary':'secondary'} aria-pressed={value==='reject'} onClick={()=>change('reject')}>{t('Reject')}</button>
        <button type="button" className="secondary" disabled={!value} onClick={()=>change('')}>{t('Undo')}</button>
      </fieldset>:<label>{t('Text')} <textarea maxLength={4096} rows={5} disabled={busy} value={value} onChange={e=>change(e.target.value)}/></label>}
    </>}
    <HeldButton className="secondary" held={busy||!changes.size} onClick={()=>void save()}>{t('Save a copy…')}</HeldButton>
    <span role="status">{status}</span>
  </section>
}
