import {expect,it} from 'vitest'
import {voiceRange,voiceReplacement} from '../src/renderer/src/state/selectionVoice'
it('replaces only the actual selected occurrence and preserves words around it',()=>{
 const text='draft draft draft',r=voiceRange('p1/f1',1,text,6,11)!
 expect(voiceReplacement(r,'p1/f1',1,text,'done')).toBe('draft done draft')
 expect(text).toBe('draft draft draft')
})
it('rejects empty, reversed, fractional and out-of-bounds selections',()=>{
 for(const [a,b] of [[0,0],[5,0],[-1,4],[0.2,2],[0,7]])expect(voiceRange('p1',1,'hello',a!,b!)).toBeNull()
})
it('rejects cross-host, rollback/newer revisions, changed selected bytes, empty, oversized and identical replacements',()=>{
 const r=voiceRange('p1',1,'hello',0,5)!
 for(const [id,version,body,newText] of [['p2',1,'hello','hello2'],['p1',3,'hello','new'],['p1',1,'jello','new'],['p1',1,'hello',''],['p1',1,'hello','x'.repeat(4097)],['p1',1,'hello','hello']] as const)
 expect(voiceReplacement(r,id,version,body,newText)).toBeNull()
})
