/// <reference types="vite/client" />
import { zipSync } from 'fflate'
import { readOfficeZip } from './officeReviewZip'

export const wordNs = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
export const pkgRels = 'http://schemas.openxmlformats.org/package/2006/relationships'
export const docRels = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
export const check = (ok: unknown) => { if (!ok) throw new Error('unsupported-office-file') }
export const elements = (el: Document | Element, ns: string, tag: string) => Array.from(el.getElementsByTagNameNS(ns, tag))
export function parsePart(bytes?: Uint8Array) {
  check(bytes)
  const s = new TextDecoder('utf-8',{fatal:true}).decode(bytes)
  check(!/<!DOCTYPE|<!ENTITY/i.test(s))
  const d = new DOMParser().parseFromString(s.replace(/^<\?xml\s+[^?]*\?>\s*/i,''), 'application/xml')
  check(d.documentElement && !d.getElementsByTagName('parsererror').length)
  return d
}
export function reviewPackage(bytes: Uint8Array, partAllowed: (name:string)=>boolean, main:string, contentType:string,
  role: (part:string)=>{type:string;relationship:string}|null) {
  const files=readOfficeZip(bytes,partAllowed)
  const seen=new Set(Object.keys(files))
  check(files['[Content_Types].xml']?.length!<=128*1024)
  const manifest=parsePart(files['[Content_Types].xml'])
  check(manifest.documentElement.namespaceURI==='http://schemas.openxmlformats.org/package/2006/content-types' && manifest.documentElement.localName==='Types')
  const ns='http://schemas.openxmlformats.org/package/2006/content-types'
  const declarations=Array.from(manifest.documentElement.children), overrides=new Map<string,string>(), defaults=new Map<string,string>()
  check(declarations.length<=512)
  for(const e of declarations){
    check(e.namespaceURI===ns)
    const type=e.getAttribute('ContentType')??''
    if(e.localName==='Override'){
      const path=e.getAttribute('PartName')??'';check(path.startsWith('/')&&seen.has(path.slice(1))&&!overrides.has(path));overrides.set(path,type)
      check(role(path.slice(1))?.type===type)
    }else{
      check(e.localName==='Default');const extension=e.getAttribute('Extension')??'';check(extension&&!defaults.has(extension));defaults.set(extension,type)
      const expected=new Set([...seen].filter(n=>n.split('.').at(-1)===extension&&n!=='[Content_Types].xml').map(n=>role(n)?.type))
      check(type==='application/xml'&&extension==='xml' || expected.size===1&&expected.has(type))
    }
  }
  for(const n of seen)if(n!=='[Content_Types].xml') {
    const expected=role(n)?.type;check(expected && expected===(overrides.get('/'+n)??defaults.get(n.split('.').at(-1)??'')))
  }
  check(elements(manifest,'http://schemas.openxmlformats.org/package/2006/content-types','Override').some(e=>e.getAttribute('PartName')==='/'+main && e.getAttribute('ContentType')===contentType))
  const rels=(part:string) => {
    const path=part ? part.replace(/([^/]+)$/,'_rels/$1.rels') : '_rels/.rels'
    check(files[path]?.length!<=128*1024)
    const doc=parsePart(files[path]);check(doc.documentElement.namespaceURI===pkgRels && doc.documentElement.localName==='Relationships')
    const base=part.includes('/') ? part.slice(0,part.lastIndexOf('/')+1) : ''
    const ids=new Set<string>()
    const entries=Array.from(doc.documentElement.children);check(entries.length<=512)
    return entries.map(e=>{
      check(e.namespaceURI===pkgRels&&e.localName==='Relationship')
      const id=e.getAttribute('Id')??'', type=e.getAttribute('Type'), target=e.getAttribute('Target')??''
      check(id && !ids.has(id));ids.add(id)
      check(!e.hasAttribute('TargetMode') || e.getAttribute('TargetMode')==='Internal')
      check(/^[a-z0-9_./-]+$/i.test(target) && !target.startsWith('//'))
      const segments:string[]=[]
      for(const segment of (target.startsWith('/') ? target.slice(1) : base+target).split('/')){
        if(segment==='..'){check(segments.length>0);segments.pop()}
        else {check(segment && segment!=='.');segments.push(segment)}
      }
      const destination=segments.join('/');check(Object.hasOwn(files,destination))
      check(type && role(destination)?.relationship===type)
      return {id,type,destination}
    })
  }
  // Resolve explicitly declared internal relationships, never network resources. Fail the
  // entire input closed if any part contains an external or unresolved destination.
  for(const path of seen) if(path.endsWith('.rels')) {
    if(path==='_rels/.rels') {check(rels('').some(r=>r.type===docRels+'/officeDocument' && r.destination===main))}
    else {const source=path.replace(/\/?_rels\//,'/').replace(/\.rels$/,'');check(Object.hasOwn(files,source));rels(source)}
  }
  check(seen.has('_rels/.rels'))
  // Reject unknown relationship targets instead of permitting active content to masquerade as an allowed filename.

  return {files,rels,write(part:string,document:XMLDocument) {
    check(Object.hasOwn(files,part))
    const updated=new TextEncoder().encode(new XMLSerializer().serializeToString(document))
    return zipSync({...files,[part]:updated},{level:1})
  }}
}

export type ReviewTarget={label:string; context:string; value:string; decision?:true}
export type OfficeReview={
  summary?:string
  targets: ReviewTarget[]
  copy(changes: ReadonlyMap<number,string>):Uint8Array
}

// Only known, inert stock-template baggage may be copied opaquely. No part contents
// leave the renderer or go to a printer. A byte change makes the input unsupported.
export async function pinnedOpaque(bytes:Uint8Array|undefined,length:number,digest:string) {
  check(bytes && bytes.length===length)
  const actual=new Uint8Array(await crypto.subtle.digest('SHA-256',new Uint8Array(bytes!)))
  check([...actual].map(b=>b.toString(16).padStart(2,'0')).join('')===digest)
}
export function packageContentType(files:Record<string,Uint8Array>,part:string) {
  const ct=parsePart(files['[Content_Types].xml']), ns='http://schemas.openxmlformats.org/package/2006/content-types'
  const overrides=elements(ct,ns,'Override').filter(e=>e.getAttribute('PartName')==='/'+part)
  check(overrides.length<=1)
  if(overrides.length)return overrides[0]!.getAttribute('ContentType')
  const defaults=elements(ct,ns,'Default').filter(e=>e.getAttribute('Extension')===part.split('.').at(-1))
  check(defaults.length===1);return defaults[0]!.getAttribute('ContentType')
}

export const officeMime='application/vnd.openxmlformats-officedocument.'
export function commonRole(part:string){
  if(part.endsWith('.rels'))return {type:'application/vnd.openxmlformats-package.relationships+xml',relationship:''}
  if(part==='docProps/core.xml')return {type:'application/vnd.openxmlformats-package.core-properties+xml',relationship:pkgRels+'/metadata/core-properties'}
  if(part==='docProps/app.xml')return {type:officeMime+'extended-properties+xml',relationship:docRels+'/extended-properties'}
  if(/^docProps\/thumbnail\.jpe?g$/i.test(part))return {type:'image/jpeg',relationship:pkgRels+'/metadata/thumbnail'}
  if(/\/media\/image\d+\.(?:png|jpe?g)$/i.test(part))return {type:part.endsWith('.png')?'image/png':'image/jpeg',relationship:docRels+'/image'}
  if(/\/theme\/theme\d+\.xml$/i.test(part))return {type:officeMime+'theme+xml',relationship:docRels+'/theme'}
  return null
}
