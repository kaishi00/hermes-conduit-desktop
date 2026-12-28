import { doctypeEnd } from './pageTheme'

/**
 * `window.hermes` for a Live Page opened by its id (hermes-conduit: Pages),
 * after the phone's PageStorageBridge: `storage.get`, `set`, `remove` and
 * `keys`, each a Promise, asked of the view that shows the frame, which keeps
 * the page's data on the host. A value crosses as JSON text, so what the page
 * gets back is what it saved. `send` answers `undelivered`: a page sends no
 * prompt. It goes in before the page's own scripts; a `::preview` page or one
 * written in a reply is never given it.
 */
export const STORAGE_SCRIPT =
  '<script>(()=>{let n=0;const w=new Map();addEventListener("message",e=>{if(e.source!==parent)return;const r=e.data&&e.data.conduitPageStorageReply;' +
  'if(!r)return;const p=w.get(r.id);if(!p)return;w.delete(r.id);if(r.ok)p[0](r.value==null?null:JSON.parse(r.value));else p[1](new Error(String(r.error||"unavailable")))});' +
  'const call=(op,key,value)=>new Promise((res,rej)=>{const id=++n;w.set(id,[res,rej]);const m={id,op};if(key!==undefined)m.key=String(key);if(value!==undefined)m.value=value;' +
  'parent.postMessage({conduitPageStorage:m},"*")});' +
  // Keep the sender and native phase getter private. A timer can still have activation after dispatch.
  'const {port1,port2}=new MessageChannel(),send=port1.postMessage.bind(port1);' +
  'parent.postMessage({conduitPageFiles:true},"*",[port2]);' +
  'const phase=Function.call.bind(Object.getOwnPropertyDescriptor(Event.prototype,"eventPhase").get);let press;' +
  'const remember=e=>{if(e.isTrusted)press=e};addEventListener("click",remember,true);addEventListener("keydown",remember,true);' +
  'port1.onmessage=({data:{id,error}})=>{const p=w.get(id);if(p){w.delete(id);if(error)p[1](new Error(error));else p[0](true)}};' +
  'const openFile=path=>new Promise((resolve,reject)=>{if(!press||!press.isTrusted||!phase(press))return reject(new Error("Tap to open a file"));' +
  'if(typeof path!=="string"||!path)return reject(new TypeError("Expected a file path"));const id=++n;w.set(id,[resolve,reject]);send({id,path})});' +
  'window.hermes={openFile,maxLength:500,send:()=>Promise.resolve({ok:false,error:"undelivered"}),storage:{get:k=>call("get",k),' +
  'set:(k,v)=>{let t;try{t=JSON.stringify(v)}catch(e){return Promise.reject(e)}if(t===undefined)return Promise.reject(new TypeError("not_json"));return call("set",k,t).then(()=>{})},' +
  'remove:k=>call("remove",k).then(()=>{}),keys:()=>call("keys")}}})()</script>'

// Claims the first port before even a script preceding <head>, but after the doctype: ahead of it, the page would
// fall back to quirks mode.
export function withStorage(html: string): string {
  const at = doctypeEnd(html) ?? 0
  return html.slice(0, at) + STORAGE_SCRIPT + html.slice(at)
}
