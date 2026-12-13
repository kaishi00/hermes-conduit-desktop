'use strict';
// Per-document URL admission and cumulative delivery budgets; no Electron or UI dependencies.
// Only a trusted caller may supply the already validated board JSON and owner predicate.
import {target, createFetcher, LIMIT as TRANSPORT} from './image-transport.mjs';
import {inspectRaster, LIMIT as RASTER} from './image-raster.mjs';
const LIMIT = Object.freeze({boardBytes:256*1024, depth:32, nodes:10000,
  urls:TRANSPORT.attempts, bytes:16*1024*1024, pixels:32*1024*1024});
const fail = reason => { throw new Error('image-policy:'+reason); };
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const list = (...values) => values.find(Array.isArray) ?? [];
const https = v => typeof v === 'string' && v.startsWith('https://') ? v : undefined;
const firstHttps = (...v) => v.map(https).find(x=>x!==undefined);
const nonblank = v => typeof v==='string' && v.trim().length>0;
const detailTypes = new Set(['images','image','text','heading','table','chart','kpis','stat','list','link','button','actions','badge','callout','source','divider','row','section','calendar_add','person','quote','weather']);
const noOwnInfo = new Set(['row','section','grid','columns','tabs','heading','text','divider','badge','include']);
// Conservative subset of declared slots from pinned readers. NOT a renderer reimplementation.
// No arbitrary recursive search; unknown shapes, saved state, ordinary links and widget data are not authority.
// Collection includes declared slots in raw branches/items even when the lenient reader later drops them.
function declaredImageUrls(boardJson) {
  if(typeof boardJson!=='string'||Buffer.byteLength(boardJson,'utf8')>LIMIT.boardBytes)fail('board-size');
  let spec;try{spec=JSON.parse(boardJson);}catch{fail('board-json');}
  const blocks=Array.isArray(spec)?spec:object(spec)?spec.blocks:null;
  if(!Array.isArray(blocks)||!blocks.length)fail('board-blocks');
  const urls=new Set();let nodes=0;
  const visit=(depth)=>{if(depth>LIMIT.depth||++nodes>LIMIT.nodes)fail('walk-limit');};
  const add=raw=>{if(raw===undefined)return;let url;try{url=target(raw).url;}catch{return;}urls.add(url);if(urls.size>LIMIT.urls)fail('url-limit');};
  function details(v,depth,inside){if(!inside&&object(v)&&Array.isArray(v.info))walk(v.info,depth+1,true);}
  function items(values,depth,inside,fn){for(const v of values){visit(depth);if(object(v))fn(v,depth,inside);}}
  function widget(values,depth){items(values,depth,false,(v,d)=>{
    if(!nonblank(v.id))return;
    switch(v.kind){
      case 'image':if(nonblank(v.alt))add(https(v.url));break;
      case 'stack':case 'row':case 'grid':case 'surface':widget(list(v.children),d+1);break;
      case 'when':widget(list(v.then),d+1);widget(list(v.else),d+1);break;
      case 'repeat':widget(list(v.template),d+1);widget(list(v.empty),d+1);break;
      // Embedded blocks, expressions, state and data cannot grant image URLs.
    }
  });}
  function walk(values,depth,inside){items(values,depth,inside,(v,d,i)=>{
    if(typeof v.type!=='string'||(i&&!detailTypes.has(v.type)))return;
    const own=()=>{if(!noOwnInfo.has(v.type))details(v,d,i);};
    switch(v.type){
      case 'image':add(firstHttps(v.url,v.src,v.image));own();break;
      case 'images':items(list(v.images,v.photos),d+1,i,(p,pd,pi)=>{const u=firstHttps(p.url,p.src);if(u!==undefined){add(u);details(p,pd,pi);}});own();break;
      case 'person':if(nonblank(v.name)){add(https(v.image??v.photo));own();}break;
      case 'list':items(list(v.items,v.rows),d+1,i,(p,pd,pi)=>{if([p.title,p.name,p.label,p.text].some(nonblank)){add(https(p.image));details(p,pd,pi);}});own();break;
      case 'tiles':items(list(v.items,v.tiles),d+1,i,(p,pd,pi)=>{if([p.title,p.name,p.label,p.caption,p.text].some(nonblank)){add(https(p.image));details(p,pd,pi);}});own();break;
      case 'steps':items(list(v.items,v.steps),d+1,i,p=>{if([p.title,p.label].some(nonblank))add(https(p.image));});own();break;
      case 'flip':items(list(v.cards),d+1,i,p=>{if([p.front,p.question].some(nonblank)&&[p.back,p.answer].some(nonblank))add(https(p.image));});own();break;
      case 'prepared':items(list(v.groups).slice(0,2),d+1,i,(g,gd)=>{if(nonblank(g.title))items(list(g.ideas),gd+1,i,p=>{if(nonblank(p.title))add(https(p.photo));});});own();break;
      case 'widget':widget(list(v.view),d+1);own();break;
      case 'row':case 'section':case 'grid':case 'columns':walk(list(v.children,v.items,v.blocks,v.content),d+1,i);break;
      case 'calendar':items(list(v.events),d+1,i,details);own();break;
      case 'kpis':case 'tasks':items(list(v.items),d+1,i,details);own();break;
      case 'upnext':items(list(v.items,v.events),d+1,i,details);own();break;
      case 'cards':items(list(v.items,v.cards),d+1,i,details);items(list(v.shelves),d+1,i,(g,gd,gi)=>items(list(g.items),gd+1,gi,details));own();break;
      case 'checklist':items(list(v.items,v.tasks,v.steps),d+1,i,details);items(list(v.groups,v.sections),d+1,i,(g,gd,gi)=>items(list(g.items,g.tasks),gd+1,gi,details));own();break;
      case 'timeline':if(Array.isArray(v.groups))items(v.groups,d+1,i,(g,gd,gi)=>items(list(g.items,g.events,g.stops,g.steps),gd+1,gi,details));else items(list(v.events,v.items,v.steps,v.stops),d+1,i,details);own();break;
      // Point-info and structured-table details need exact label/column normalization; withheld for now.
      case 'table':case 'chart':case 'stat':case 'link':case 'button':case 'actions':case 'callout':case 'source':case 'calendar_add':case 'quote':case 'weather':own();break;
      // Unknown and unreviewed container forms are deliberately not traversed.
    }
  });}
  walk(blocks,0,false);
  return Object.freeze([...urls]);
}
// Per-document delivery budget, not a measure of Chromium resident memory.
// The factory has an injected seam for synthetic tests only; production wiring must not expose it to IPC.
function createDocumentImages(boardJson, {enabled=false, current, factory=createFetcher}={}) {
  if(typeof enabled!=='boolean'||typeof current!=='function')fail('owner');
  const urls=enabled?declaredImageUrls(boardJson):[];
  const allowed=new Set(urls), pending=new Set();
  const fetcher=enabled?factory(urls):null;
  let revoked=false,bytes=0,pixels=0,attempts=0,active=0;
  const revoke=()=>{if(!revoked){revoked=true;fetcher?.revoke();}};
  const live=()=>{if(revoked)return false;let ok=false;try{ok=current()===true;}catch{}if(!ok)revoke();return ok;};
  async function load(raw){
    if(!enabled||!live())fail('disabled-or-revoked');
    const url=target(raw).url;
    if(!allowed.has(url)||pending.has(url)||active>=TRANSPORT.active||attempts>=TRANSPORT.attempts||bytes>=LIMIT.bytes||pixels>=LIMIT.pixels)fail('admission');
    attempts++;active++;pending.add(url);
    try {
      const r=await fetcher.load(url);
      if(!live())fail('revoked');
      const size=inspectRaster(r.mime,r.bytes), cost=size.width*size.height;
      if(r.bytes.length>LIMIT.bytes-bytes||cost>LIMIT.pixels-pixels)fail('delivery-budget');
      // No await between admission to the cumulative budget and publication.
      bytes+=r.bytes.length;pixels+=cost;
      return {mime:size.mime,bytes:r.bytes,width:size.width,height:size.height};
    }finally{active--;pending.delete(url);}
  }
  return Object.freeze({load,revoke,stats:()=>({allowed:allowed.size,attempts,active,bytes,pixels,revoked})});
}
export {declaredImageUrls,createDocumentImages,LIMIT};
