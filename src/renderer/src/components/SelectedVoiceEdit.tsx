import {useCallback,useEffect,useId,useLayoutEffect,useRef,useState} from 'react'
import {t} from '@shared/i18n'
import {useRecorder} from '../state/useRecorder'
import {blobToBase64,transcribe} from '../state/voice'
import {pictureHost} from '../state/gatewayPictures'
import {voiceRange,voiceReplacement,type VoiceRange} from '../state/selectionVoice'

type Props={scope:string;host:string;connectionScope:string;profile?:string;draft:string;selection:()=>[number,number];onChange:(value:string)=>void}
type Stage='idle'|'permission'|'record'|'transcribe'|'review'
export function SelectedVoiceEdit({scope,host,connectionScope,profile,draft,selection,onChange}:Props) {
  const disclosure=useId()
  const recorder=useRecorder(), {start,stop,cancel}=recorder
  const [stage,setStage]=useState<Stage>('idle'),[words,setWords]=useState(''),[message,note]=useState('')
  const [serial,markRevision]=useState(0)
  const [undo,setUndo]=useState<{scope:string;revision:number;before:string;after:string}|null>(null)
  const range=useRef<VoiceRange|null>(null), revision=useRef(0), generation=useRef(0)
  const abort=useRef<AbortController|null>(null),busy=useRef(false),applying=useRef(false)
  const wordsNow=useRef(words);wordsNow.current=words
  const authority=async()=>{
    try {const live=await window.conduit.status();return !!host&&pictureHost()===host&&live.phase==='open'&&live.url===host&&live.connectionScope===connectionScope}
    catch{return false}
  }
  const invalidate=useCallback(()=>{
    ++generation.current;range.current=null;busy.current=false;applying.current=false;abort.current?.abort();abort.current=null;cancel()
  },[cancel])
  const reset=useCallback(()=>{invalidate();setStage('idle');setWords('');note('')},[invalidate])
  // Even A→B→A is a newer draft. Late transcripts never cross a profile, file or revision.
  useLayoutEffect(()=>{markRevision(++revision.current);reset();return invalidate},[scope,draft,reset,invalidate])
  useEffect(()=>{if(stage!=='record')return;const timer=setTimeout(reset,60000);return ()=>clearTimeout(timer)},[stage,reset])
  const begin=async()=>{
    if(busy.current)return
    const [a,b]=selection(), picked=voiceRange(scope,revision.current,draft,a,b)
    if(!picked){note(t('Select the words to replace first.'));return}
    busy.current=true;const run=++generation.current;range.current=picked;setStage('permission');note('')
    try {
      const same=await authority();if(run!==generation.current)return
      if(!same)throw Error()
      const ok=await start({onCapped:()=>{if(run===generation.current)reset()}})
      if(run!==generation.current)return
      if(!ok){reset();note(t('Couldn’t record a replacement.'));return}
      setStage('record')
    }catch{if(run===generation.current){reset();note(t('Couldn’t record a replacement.'))}}
  }
  const finish=async()=>{
    if(stage!=='record' || abort.current)return
    const run=generation.current,controller=new AbortController();abort.current=controller;setStage('transcribe')
    try {
      const clip=await stop();if(run!==generation.current)return
      if(!clip)throw Error()
      const base64=await blobToBase64(clip.blob);if(run!==generation.current)return
      // Read main’s live connection after blob conversion, before any audio can leave the renderer.
      const same=await authority();if(run!==generation.current)return
      if(!same)throw Error()
      // Main enforces the same pinned host again at IPC dispatch (even if React has not committed).
      const heard=await transcribe(base64,clip.mime,profile,controller.signal,undefined,host,connectionScope)
      const still=await authority();if(run!==generation.current)return
      if(!still)throw Error()
      if(!heard.trim()||heard.length>4096)throw Error()
      setWords(heard);setStage('review')
    }catch{if(run===generation.current){reset();note(t('No replacement was transcribed.'))}}
  }
  const next=range.current ? voiceReplacement(range.current,scope,revision.current,draft,words) : null
  const apply=async()=>{
    if(stage!=='review'||next===null||applying.current)return
    const run=generation.current;applying.current=true
    const same=await authority();if(run!==generation.current)return
    applying.current=false
    if(!same){reset();note(t('No replacement was transcribed.'));return}
    if(wordsNow.current!==words)return
    const previous={scope,revision:revision.current+1,before:draft,after:next}
    reset();setUndo(previous);onChange(next)
  }
  const canUndo=undo!==null && undo.scope===scope && undo.revision===serial && undo.after===draft
  const undoVoice=async()=>{
    if(!canUndo||applying.current)return
    const run=generation.current;applying.current=true
    const same=await authority();if(run!==generation.current)return
    applying.current=false
    if(same)onChange(undo!.before)
    setUndo(null)
  }
  return <section aria-label={t('Dictate replacement')} aria-busy={stage==='permission'||stage==='transcribe'} className="selected-voice-edit">
    {stage==='idle' && <button type="button" className="secondary" onMouseDown={e=>e.preventDefault()} onClick={()=>void begin()}>{t('Dictate replacement')}</button>}
    {stage==='record' && <small id={disclosure}>{t('Transcribe sends only this recording to this profile’s speech service.')}</small>}
    {stage==='record' && <button aria-describedby={disclosure} type="button" className="secondary" onClick={()=>void finish()}>{t('Transcribe')}</button>}
    {stage==='review' && <fieldset><legend>{t('Review')}</legend>
      <del>{range.current?.before}</del><br/><label>{t('Replace')} <textarea rows={2} maxLength={4096} value={words} onChange={e=>setWords(e.target.value)}/></label>
      <button type="button" className="primary" disabled={next===null} onClick={()=>void apply()}>{t('Apply')}</button>
    </fieldset>}
    {stage!=='idle' && <button type="button" className="secondary" onClick={reset}>{t('Cancel')}</button>}
    {stage==='idle'&&canUndo&&<button type="button" className="secondary" onClick={()=>void undoVoice()}>{t('Undo')}</button>}
    <span role="status">{stage==='record'?t('Dictation'):message}</span>
  </section>
}
