import { serveDemo } from '../scripts/demo-server.mjs'
import { _electron } from 'playwright'
import fs from 'node:fs'
import {resolve, join} from 'node:path'
import {tmpdir} from 'node:os'
import {createRequire} from 'node:module'
import assert from 'node:assert/strict'
const home=fs.mkdtempSync(join(tmpdir(),'conduit-voice-'))
const binary=process.env.ELECTRON_PATH || createRequire(import.meta.url)('electron')
const {url,close}=await serveDemo()
let app, lastPage
try {
 app=await _electron.launch({executablePath:binary,args:[...(process.env.CI_HEADLESS==='1'?['--ozone-platform=headless','--headless']:[]),'--user-data-dir='+join(home,'profile'),resolve('test/fixtures/voice-shell.cjs')],env:{...process.env,XDG_CACHE_HOME:join(home,'cache'),VOICE_FIXTURE_URL:url},timeout:18000})
 const page=await app.firstWindow();lastPage=page; page.setDefaultTimeout(15000); await page.setViewportSize({width:1280,height:880})
 await page.locator('nav button[aria-label^="Artifacts"]').first().waitFor()

 await page.evaluate(()=>{
   const bridge=window.conduit, old=bridge.httpOutcome.bind(bridge), status=bridge.status.bind(bridge)
   window.fixtureHost='https://demo.hermesconduit.app';window.fixtureScope='synthetic-demo-scope';window.audioIpc=[]
   bridge.status=async()=>({...await status(),url:window.fixtureHost,connectionScope:window.fixtureScope})
   const arrayBuffer=Blob.prototype.arrayBuffer
   Blob.prototype.arrayBuffer=async function(){
     if(window.delayBlob){window.delayBlob=false;await new Promise(r=>window.releaseBlob=r)}
     return arrayBuffer.call(this)
   }
   const path='/fixture/Status.md'
   window.fixtureReads=[];window.testRequests=[];window.testDictation='approved';window.testStreams=0
   Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:async()=>{
     ++window.testStreams
     return {getTracks:()=>[{stop(){}}]}
   }})
   window.MediaRecorder=class {
     static isTypeSupported(){return true} state='inactive';mimeType='audio/webm'
     start(){this.state='recording'}
     stop(){if(this.state==='inactive')return;this.state='inactive';queueMicrotask(()=>{
       this.ondataavailable?.({data:new Blob(['SYNTHETIC-TEST-FIXTURE-NOT-AUDIO'])});this.onstop?.()
     })}
   }
   window.AudioContext=class {
     createMediaStreamSource(){return {connect(){}}}
     createAnalyser(){return {fftSize:16,getByteTimeDomainData(arr){arr.fill(128)}}}
     async close(){}
   }
   bridge.httpOutcome=async(method,route,body,...rest)=>{
     window.fixtureReads.push([method,route]); if(route.includes('/capabilities'))return {ok:true,result:{ok:true,version:'0.999.0',capabilities:['artifacts','workspace-files']}}
     if(route.includes('/conduit_push/artifacts'))return {ok:true,result:{ok:true,items:[{kind:'document',source:'written',session_id:'s1',session_title:'Chat',message_id:1,timestamp:1000,path,exists:true}],next_before:null}}
     if(route.includes('/workspace/list'))return {ok:true,result:{entries:[{path,name:'Status.md',mtime:100}]}}
     if(route.includes('read-text'))return {ok:true,result:{text:'draft draft draft'}}
     if(route.includes('/audio/transcribe')){
       const pinned=rest[1],scope=rest[3];window.audioIpc.push(pinned)
       if(window.switchOnAudioIpc) {window.switchOnAudioIpc=false;window.fixtureHost='https://other.invalid'}
       // Same dispatch rule as main’s pinnedHostMatches: a changed host refuses before transport.
       if(window.swapScopeOnAudioIpc){window.swapScopeOnAudioIpc=false;window.fixtureScope='different-session'}
       if(pinned!==window.fixtureHost||scope!==window.fixtureScope)return {ok:false,error:'That Hermes is no longer shown.'}
       const payload=typeof body==='function'?body():null
       if(!payload)return {ok:false,error:'Retired'}
       window.testRequests.push({route,body:payload})
       if(window.delayTranscription)await new Promise(r=>{window.resolveTranscription=r})
       return {ok:true,result:{transcript:window.testDictation}}
     }
     if(method==='POST'&&!route.includes('/audio/transcribe'))window.testRequests.push({route,body})
     return old(method,route,body,...rest)
   }
 })
 await page.locator('nav button[aria-label^="Artifacts"]').first().click()
 await page.locator('.artifact-main').filter({hasText:'Status.md'}).first().click()
 await page.getByRole('button',{name:'Edit',exact:true}).click()
 const editor=page.locator('textarea.ws-editor'), voice=page.locator('.selected-voice-edit')
 await editor.waitFor()
 const start=voice.getByRole('button',{name:'Dictate replacement',exact:true}), stop=voice.getByRole('button',{name:'Transcribe',exact:true})
 await start.click()
 await voice.getByText('Select the words to replace first.').waitFor()
 assert.equal(await page.evaluate(()=>window.testStreams),0)
 const choose=()=>editor.evaluate(el=>{el.focus();el.setSelectionRange(6,11)})
 await choose();await start.click();await voice.getByRole('button',{name:'Cancel'}).click()
 assert.equal(await page.evaluate(()=>window.testRequests.filter(r=>r.route.includes('/audio/')).length),0)
 await choose();await start.click();await stop.click()
 await voice.locator('textarea').waitFor()
 assert.equal(await editor.inputValue(),'draft draft draft')
 assert.equal(await voice.locator('del').innerText(),'draft')
 assert.equal(await voice.locator('textarea').inputValue(),'approved')
 await voice.getByRole('button',{name:'Apply',exact:true}).click()
 await page.waitForFunction(()=>document.querySelector('textarea.ws-editor')?.value==='draft approved draft')
 assert.equal(await editor.inputValue(),'draft approved draft')
 await voice.getByRole('button',{name:'Undo',exact:true}).click()
 await page.waitForFunction(()=>document.querySelector('textarea.ws-editor')?.value==='draft draft draft')
 assert.equal(await editor.inputValue(),'draft draft draft')
 // Simulate main changing hosts during asynchronous Blob conversion, without a renderer status event.
 await choose();await start.click();await page.evaluate(()=>{window.delayBlob=true});await stop.click()
 await page.waitForFunction(()=>typeof window.releaseBlob==='function')
 await page.evaluate(()=>{window.fixtureHost='https://other.invalid';window.releaseBlob()})
 await start.waitFor();assert.equal(await page.evaluate(()=>window.audioIpc.length),1)
 assert.equal(await page.evaluate(()=>window.testRequests.filter(r=>r.route.includes('/audio/')).length),1)
 await page.evaluate(()=>{window.fixtureHost='https://demo.hermesconduit.app';window.switchOnAudioIpc=true})
 // Main changes hosts just after renderer reads its status; pinned IPC must refuse before upload.
 await choose();await start.click();await stop.click();await start.waitFor()
 assert.equal(await page.evaluate(()=>window.audioIpc.length),2)
 assert.equal(await page.evaluate(()=>window.testRequests.filter(r=>r.route.includes('/audio/')).length),1)
 await page.evaluate(()=>{window.fixtureHost='https://demo.hermesconduit.app'})
 await choose();await start.click();await stop.waitFor();await page.evaluate(()=>{window.fixtureScope='different-session'});await stop.click();await start.waitFor()
 assert.equal(await page.evaluate(()=>window.audioIpc.length),2)
 await page.evaluate(()=>{window.fixtureScope='synthetic-demo-scope';window.swapScopeOnAudioIpc=true})
 await choose();await start.click();await stop.click();await start.waitFor()
 assert.equal(await page.evaluate(()=>window.audioIpc.length),3)
 assert.equal(await page.evaluate(()=>window.testRequests.filter(r=>r.route.includes('/audio/')).length),1)
 // A successful response is still retired if main re-signs in before it reaches the preview.
 await page.evaluate(()=>{window.fixtureScope='synthetic-demo-scope';window.delayTranscription=true;window.resolveTranscription=null})
 await choose();await start.click();await stop.click();await page.waitForFunction(()=>typeof window.resolveTranscription==='function')
 await page.evaluate(()=>{window.fixtureScope='different-session';window.resolveTranscription()})
 await start.waitFor();assert.equal(await voice.getByRole('button',{name:'Apply',exact:true}).count(),0)
 // An already visible proposal cannot apply after re-sign-in, either.
 await page.evaluate(()=>{window.fixtureScope='synthetic-demo-scope';window.delayTranscription=false;window.resolveTranscription=null})
 await choose();await start.click();await stop.click();await voice.locator('textarea').waitFor()
 await page.evaluate(()=>{window.fixtureScope='different-session'})
 await voice.getByRole('button',{name:'Apply',exact:true}).click();await start.waitFor();assert.equal(await editor.inputValue(),'draft draft draft')
 await page.evaluate(()=>{window.fixtureScope='synthetic-demo-scope'})
 await choose();await start.click();await page.evaluate(()=>{window.delayTranscription=true});await stop.click()
 await page.waitForFunction(()=>typeof window.resolveTranscription==='function')
 await editor.fill('new version')
 await page.evaluate(()=>window.resolveTranscription())
 await start.waitFor();assert.equal(await editor.inputValue(),'new version')
 assert.equal(await voice.getByRole('button',{name:'Apply',exact:true}).count(),0)
 const all=await page.evaluate(()=>window.testRequests)
 const posts=all.filter(r=>r.route.includes('/audio/transcribe'))
 assert.equal(posts.length,4);assert.deepEqual(await page.evaluate(()=>window.audioIpc),Array(6).fill('https://demo.hermesconduit.app'));assert.ok(posts.every(r=>!JSON.stringify(r.body).includes('draft')))
 assert.ok(!all.some(r=>/chat.*send|workspace\/save/.test(r.route)))
 console.log(JSON.stringify({result:'PASS',entry:'Desktop Artifacts > Status.md > Edit > select second draft > Dictate > Review > Apply > Undo',tests:['empty selection: no mic','cancel: no upload','original unaffected before explicit Apply','replace selected occurrence only','Undo','late transcript discarded after edit','host switch during blob conversion: no audio IPC','host switch just before IPC dispatch: transport refused','same URL new sign-in: no audio IPC','same URL new sign-in at dispatch: transport refused','same URL re-sign-in retires late transcript','same URL re-sign-in retires visible proposal'],audio:'synthetic token only; no physical mic, call or external provider',transcriptions:posts.length,chatSends:0,hostWrites:0}))
} catch (error) { if(lastPage) console.error(await lastPage.evaluate(()=>({pane:document.querySelector('.ws-viewer')?.innerText,reads:window.fixtureReads?.slice(-15)}))); throw error } finally {await app?.close();close();fs.rmSync(home,{recursive:true,force:true})}
