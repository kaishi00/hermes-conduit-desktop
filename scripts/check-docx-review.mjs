import { serveDemo } from '../scripts/demo-server.mjs'
import { _electron } from 'playwright'
import fs from 'node:fs'
import {unzipSync,zipSync,strToU8,strFromU8} from 'fflate'
import {resolve, join} from 'node:path'
import {tmpdir} from 'node:os'
import {createRequire} from 'node:module'
import assert from 'node:assert/strict'
const home=fs.mkdtempSync(join(tmpdir(),'conduit-office-docx-'))
const binary=process.env.ELECTRON_PATH || createRequire(import.meta.url)('electron')
const {url,close}=await serveDemo()
let app
try {
 app=await _electron.launch({executablePath:binary,args:[...(process.env.CI_HEADLESS==='1'?['--ozone-platform=headless','--headless']:[]),'--user-data-dir='+join(home,'profile'),resolve('test/fixtures/office-shell.cjs')],env:{...process.env,XDG_CACHE_HOME:join(home,'cache'),OFFICE_FIXTURE_URL:url},timeout:18000})
 const page=await app.firstWindow(); page.setDefaultTimeout(15000); await page.setViewportSize({width:1280,height:880})
 await page.locator('nav button[aria-label^="Artifacts"]').first().waitFor()
 const base64=fs.readFileSync('test/fixtures/review-edits.docx').toString('base64')
 await page.evaluate(b64=>{
   const bridge=window.conduit, old=bridge.httpOutcome.bind(bridge)
   window.fixtureWrites=[]; window.savedCopies=[]
   bridge.httpOutcome=(method,path,body,...rest)=>{
     if(method!=='GET')window.fixtureWrites.push([method,path])
     if(path.startsWith('/api/plugins/conduit_push/artifacts?')||path==='/api/plugins/conduit_push/artifacts')return Promise.resolve({ok:true,result:{ok:true,items:[{kind:'document',source:'written',session_id:'s1',session_title:'Chat',message_id:1,timestamp:1000,path:'/fixture/Review.docx',exists:true}],next_before:null}})
     if(path.startsWith('/api/fs/read-data-url?'))return Promise.resolve({ok:true,result:{data_url:'data:application/octet-stream;base64,'+b64}})
     return old(method,path,body,...rest)
   }
   bridge.saveBytes=async(name,bytes)=>{window.savedCopies.push({name,bytes:[...new Uint8Array(bytes)]});return true}
 },base64)

 // These are non-executing synthetic format/compatibility fixtures; no outside connections.
 const chunk=fs.readdirSync('out/demo/assets').find(n=>n.startsWith('docx.office-review-') && n.endsWith('.js'))
 assert.ok(chunk)
 const native='/assets/'+chunk
 const run=async(b64,probe)=>page.evaluate(async({b64,probe,native})=>{
   try {
     const mod=await import(native), data=Uint8Array.from(atob(b64),c=>c.charCodeAt(0)), model=await mod.open(data)
     if(probe==='bad-edit')model.copy(new Map([[9999,'unused']]))
     else if(probe==='empty')model.copy(new Map())
     else if(probe==='reject')return {ok:true,bytes:Array.from(model.copy(new Map([[0,'reject'],[1,'reject']])))}
     return {ok:true,count:model.targets.length}
   }catch{return {ok:false}}
 },{b64,probe,native})
 assert.ok((await run(base64,'read')).ok)
 const empty=fs.readFileSync('test/fixtures/default-empty.docx').toString('base64');assert.deepEqual(await run(empty,'read'),{ok:true,count:0})
 assert.equal((await run(base64,'bad-edit')).ok,false)
 assert.equal((await run(base64,'empty')).ok,false)
 const original=unzipSync(Buffer.from(base64,'base64'))
 const variant=(fn)=>{const f={...original};fn(f);return Buffer.from(zipSync(f)).toString('base64')}
 assert.equal((await run(variant(f=>{f['unknown/embedded-part.bin']=new Uint8Array()}),'read')).ok,false)
 assert.equal((await run(variant(f=>{f['_rels/.rels']=strToU8(strFromU8(f['_rels/.rels']).replace('<Relationship ','<Relationship TargetMode="External" '))}),'read')).ok,false)
 assert.equal((await run(variant(f=>{const k='customXml/item1.xml';const b=f[k].slice();b[b.length-1]^=1;f[k]=b}),'read')).ok,false)
 assert.equal((await run(variant(f=>{const k='word/_rels/document.xml.rels';f[k]=strToU8(strFromU8(f[k]).replace('relationships/customXml"','relationships/other"'))}),'read')).ok,false)
 assert.equal((await run(variant(f=>{const k='[Content_Types].xml';f[k]=strToU8(strFromU8(f[k]).replace('application/vnd.openxmlformats-officedocument.customXmlProperties+xml','application/octet-stream'))}),'read')).ok,false)
 assert.equal((await run(variant(f=>{const k='word/_rels/document.xml.rels';f[k]=strToU8(strFromU8(f[k]).replace('relationships/styles"','relationships/vbaProject"'))}),'read')).ok,false)
 assert.equal((await run(variant(f=>{const k='[Content_Types].xml';f[k]=strToU8(strFromU8(f[k]).replace('wordprocessingml.styles+xml','vbaProject'))}),'read')).ok,false)
 assert.equal((await run(Buffer.from('Not a document').toString('base64'),'read')).ok,false)

 const refused=await run(base64,'reject')
 assert.ok(refused.ok)
 const restored=strFromU8(unzipSync(Uint8Array.from(refused.bytes))['word/document.xml'])
 assert.ok(restored.includes('blocked') && !restored.includes('ready'))
 assert.ok(!/<w:(ins|del)\b/.test(restored))
 console.log('PASS: independent native-parser format limits and rejection controls')
 await page.locator('nav button[aria-label^="Artifacts"]').first().click()
 await page.locator('.artifact-main').filter({hasText:'Review.docx'}).first().click()
 await page.waitForFunction(()=>document.querySelector('.office-review') || document.querySelector('.artifact-viewer-note'))
 const wf=page.locator('.office-review')
 const pick=wf.getByRole('combobox');await pick.waitFor()
 await pick.selectOption({label:'− blocked'});await wf.getByRole('button',{name:'Apply',exact:true}).click()
 await pick.selectOption({label:'+ ready'});await wf.getByRole('button',{name:'Apply',exact:true}).click()
 await page.getByRole('button',{name:'Save a copy…',exact:true}).click()
 await page.getByText('Copy saved. No changes sent to Hermes.',{exact:true}).waitFor()
 const result=await page.evaluate(()=>({saved:window.savedCopies,writes:window.fixtureWrites}))
 assert.equal(result.saved.length,1);assert.equal(result.saved[0].name,'Review (edited).docx')
 assert.ok(!result.writes.some(([,path])=>path.includes('/api/fs/')))
 if (process.env.OFFICE_OUTPUT) fs.writeFileSync(process.env.OFFICE_OUTPUT,Uint8Array.from(result.saved[0].bytes),{flag:'wx'})
 console.log(JSON.stringify({result:'PASS',entry:'Desktop demo > Artifacts > Review.docx > review changes > Save a copy',electron:await app.evaluate(()=>process.versions.electron),chrome:await app.evaluate(()=>process.versions.chrome),saved:result.saved[0].name,hostFileWrites:0,saveDialog:'stubbed; inspected actual bytes'}))
} finally {await app?.close();close();fs.rmSync(home,{recursive:true,force:true})}
