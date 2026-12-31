import {commonRole,docRels,officeMime,check,pinnedOpaque,packageContentType,elements,parsePart,reviewPackage,wordNs as w,type OfficeReview} from './officeReviewPackage'
const name='word/document.xml'
const allowed=/^(?:\[Content_Types\]\.xml|_rels\/\.rels|docProps\/(?:core\.xml|app\.xml|thumbnail\.jpe?g)|word\/(?:document|styles|stylesWithEffects|settings|webSettings|fontTable|numbering)\.xml|word\/_rels\/document\.xml\.rels|word\/theme\/theme\d+\.xml|word\/media\/image\d+\.(?:png|jpe?g))$/
function role(part:string){
  if(part==='customXml/item1.xml')return {type:'application/xml',relationship:docRels+'/customXml'}
  if(part==='customXml/itemProps1.xml')return {type:officeMime+'customXmlProperties+xml',relationship:docRels+'/customXmlProps'}
  if(part==='word/stylesWithEffects.xml')return {type:'application/vnd.ms-word.stylesWithEffects+xml',relationship:'http://schemas.microsoft.com/office/2007/relationships/stylesWithEffects'}
  const field=/^word\/(document|styles|settings|webSettings|fontTable|numbering)\.xml$/.exec(part)?.[1]
  if(field)return {type:officeMime+'wordprocessingml.'+(field==='document'?'document.main':field)+'+xml',relationship:docRels+'/'+(field==='document'?'officeDocument':field)}
  return commonRole(part)
}
function changes(doc:XMLDocument) {
  check(doc.documentElement.namespaceURI===w && doc.documentElement.localName==='document')
  // Only run insertions/deletions in body paragraphs. Never partly resolve a move,
  // a table revision, a rich field, a paragraph mark or a nested/misaligned change.
  const revisionIds=new Set<string>()
  const tags=Array.from(doc.getElementsByTagName('*')).filter(e=>e.namespaceURI===w)
  check(!tags.some(e=>/^(?:move|.*PrChange$|conflict|cellIns|cellDel|cellMerge|trackChange|fldChar|instrText|fldSimple|altChunk)/.test(e.localName)))
  const revisions=tags.filter(e=>e.localName==='ins'||e.localName==='del')
  check(revisions.length<=300)
  return revisions.map(e=>{
    const isAdd=e.localName==='ins', p=e.parentElement, id=e.getAttributeNS(w,'id')??e.getAttribute('w:id')??''
    check(id && !revisionIds.has(id));revisionIds.add(id)
    check(p?.namespaceURI===w&&p?.localName==='p')
    const runs=Array.from(e.children);check(runs.length>0&&runs.every(r=>r.namespaceURI===w&&r.localName==='r'))
    for(const run of runs)check(Array.from(run.children).every(c=>c.namespaceURI===w&&[isAdd?'t':'delText','rPr'].includes(c.localName)))
    const texts=elements(e,w,isAdd?'t':'delText');check(texts.length>0)
    const text=texts.map(n=>n.textContent).join('')
    return {e,texts,isAdd,target:{label:(isAdd?'+ ':'− ')+text.slice(0,50), context:[e.getAttributeNS(w,'author')??e.getAttribute('w:author'),(p?.textContent??'').slice(0,1000)].filter(Boolean).join('\n'),value:'',decision:true as const}}
  })
}
export async function open(bytes:Uint8Array):Promise<OfficeReview> {
  const pack=reviewPackage(bytes,n=>allowed.test(n)||['customXml/item1.xml','customXml/_rels/item1.xml.rels','customXml/itemProps1.xml'].includes(n),name,'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml',role)
  if(Object.keys(pack.files).some(n=>n.startsWith('customXml/'))) {
    const item='customXml/item1.xml', props='customXml/itemProps1.xml',meta='customXml/_rels/item1.xml.rels'
    const ns='http://schemas.openxmlformats.org/officeDocument/2006/relationships/'
    const links=pack.rels(name).filter(r=>r.destination.startsWith('customXml/'))
    check(links.length===1 && links[0]!.type===ns+'customXml' && links[0]!.destination===item)
    check(packageContentType(pack.files,item)==='application/xml' && packageContentType(pack.files,props)==='application/vnd.openxmlformats-officedocument.customXmlProperties+xml')
    await pinnedOpaque(pack.files[item],262,'a86086ffc5d8e83ebd6c71a55d1d2efaa31b137977f5f3a752366e1023612144')
    await pinnedOpaque(pack.files[props],354,'c542307b13ec29a8b546217bb37936ab4822e044b265d2952985ec3d6afed24e')
    await pinnedOpaque(pack.files[meta],295,'1ca6c9a64edcebe24ee703a54403611b322d96da33371779e742d2d3f7ed7a6c')
  }
  const original=parsePart(pack.files[name]), initial=changes(original)
  const summary=initial.length ? undefined : elements(original,w,'p').map(p=>p.textContent??'').join('\n').slice(0,12000)
  return {summary,targets:initial.map(c=>c.target),copy(edits) {
    check(edits.size>0)
    const doc=parsePart(pack.files[name]), entries=changes(doc)
    for(const [i,decision] of edits) {
      const item=entries[i];check(item&&['accept','reject'].includes(decision))
      const {e,isAdd,texts}=item!
      if((decision==='accept')===isAdd) {
        if(!isAdd)for(const t of texts) {
          const replacement=doc.createElementNS(w,(t.prefix?t.prefix+':':'')+'t')
          for(const attr of Array.from(t.attributes))replacement.setAttributeNS(attr.namespaceURI,attr.name,attr.value)
          replacement.textContent=t.textContent;t.parentNode!.replaceChild(replacement,t)
        }
        while(e.firstChild)e.parentNode!.insertBefore(e.firstChild,e)
      }
      e.remove()
    }
    return pack.write(name,doc)
  }}
}
