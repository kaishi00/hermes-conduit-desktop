/** A speaker is editing the exact range they selected, not every instance of the same words. */
export type VoiceRange={scope:string; revision:number; start:number; end:number; before:string}
export function voiceRange(scope:string,revision:number,source:string,start:number,end:number):VoiceRange|null {
  if(!scope || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start<0 || end<=start || end>source.length || end-start>4096)return null
  return {scope,revision,start,end,before:source.slice(start,end)}
}
export function voiceReplacement(range:VoiceRange,scope:string,revision:number,source:string,replacement:string) {
  if(scope!==range.scope || revision!==range.revision || source.slice(range.start,range.end)!==range.before || !replacement.trim() || replacement.length>4096 || replacement===range.before)return null
  return source.slice(0,range.start)+replacement+source.slice(range.end)
}
