/** Exercises the actual built renderer with its synthetic demo host. Substitute only the local Save dialog (never network or disk). */
import assert from 'node:assert/strict'
import { chromium, _electron as electron } from 'playwright'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { serveDemo } from './demo-server.mjs'
const {url,close}=await serveDemo()
let browser, app
try {
  let page
  if (process.env.EVIDENCE_ELECTRON) {
    // Headless Electron is useful on a CI image that already has the exact desktop runtime but no separate Chromium.
    const scratch=await mkdtemp(join(tmpdir(),'conduit-evidence-smoke-'))
    const shell=join(scratch,'shell.cjs')
    await writeFile(shell, `const {app,BrowserWindow,session}=require('electron')
      app.commandLine.appendSwitch('disable-gpu')
      app.whenReady().then(()=>{
        session.defaultSession.webRequest.onBeforeRequest((r,done)=>done({cancel:!r.url.startsWith(process.env.TEST_URL)&&!r.url.startsWith('data:')&&!r.url.startsWith('blob:')}))
        new BrowserWindow({width:1280,height:820,webPreferences:{sandbox:true,contextIsolation:true,backgroundThrottling:false}}).loadURL(process.env.TEST_URL)
      })`)
    app=await electron.launch({executablePath:process.env.EVIDENCE_ELECTRON,args:['--ozone-platform=headless','--headless','--user-data-dir='+join(scratch,'profile'),shell],env:{...process.env,TEST_URL:url,XDG_CACHE_HOME:join(scratch,'cache')}})
    page=await app.firstWindow()
    await page.setViewportSize({width:1280,height:820})
    console.log('Electron/Chromium', await app.evaluate(()=>[process.versions.electron,process.versions.chrome]))
  } else {
    browser=await chromium.launch(process.env.CHROMIUM_PATH ? {executablePath:process.env.CHROMIUM_PATH} : {})
    page=await browser.newPage({viewport:{width:1280,height:820}})
  }
  // Keep the fixture offline other than the disposable local app.
  await page.route('**/*',route=>route.request().url().startsWith(url)||route.request().url().startsWith('data:') ? route.continue() : route.abort())
  await page.goto(url)
  await page.locator('nav button[aria-label^="Artifacts"]').first().click()
  page.setDefaultTimeout(12000)
  const drawer=page.locator('summary').getByText('Evidence notebook',{exact:true}).or(page.locator('summary').filter({hasText:/^Evidence notebook$/})).first()
  await drawer.focus()
  await page.keyboard.press('Enter')
  await page.getByRole('button',{name:'New evidence notebook'}).click()
  const notebook=page.getByRole('region',{name:'Evidence notebook'})
  await notebook.waitFor()
  await page.evaluate(()=>{
    window.__notebookSaved=[]
    window.__saveResult=false
    window.conduit.saveBytes=async(name,bytes)=>{
      window.__notebookSaved.push({name,text:new TextDecoder().decode(bytes)})
      return window.__saveResult
    }
  })
  async function enter(stance,quote,version) {
    await notebook.getByLabel('Title',{exact:true}).fill('Export study')
    await notebook.getByLabel('Claim',{exact:true}).fill('Format A is supported')
    await notebook.getByLabel('Status',{exact:true}).selectOption(stance)
    await notebook.getByLabel('Source',{exact:true}).fill('https://example.invalid/spec')
    await notebook.getByLabel('Version',{exact:true}).fill(version)
    await notebook.getByLabel('Reference',{exact:true}).fill('§4')
    await notebook.getByLabel('Quote',{exact:true}).fill(quote)
  }
  const save=notebook.getByRole('button',{name:'Save a copy…'})
  await enter('supports','Yes.\n<img src="https://example.invalid/ignored">','rev1')
  await save.focus()
  await page.keyboard.press('Enter')
  await page.waitForFunction(()=>window.__notebookSaved.length===1)
  assert.equal(await notebook.locator('h4').count(),0,'cancelled save made new claim visible')
  assert.equal(await notebook.getByLabel('Version',{exact:true}).inputValue(),'rev1','cancel erased input')
  await page.evaluate(()=>{window.__saveResult=true})
  await save.click()
  await notebook.getByRole('heading',{name:'Format A is supported'}).waitFor()
  await enter('challenges','No, disabled in rev2.','rev2')
  await save.click()
  await notebook.getByText('Sources disagree',{exact:true}).waitFor()
  await notebook.getByRole('button',{name:'Export evidence as text…'}).click()
  await page.waitForFunction(()=>window.__notebookSaved.length===4)
  const files=await page.evaluate(()=>window.__notebookSaved)
  assert.equal(files[2].name,'Export study.evidence.json')
  assert.deepEqual(JSON.parse(files[2].text).citations.map(x=>[x.stance,x.version]),[['supports','rev1'],['challenges','rev2']])
  assert.equal(files[3].name,'Export study.sources.txt')
  assert.match(files[3].text,/Sources disagree\./)
  for(const c of JSON.parse(files[2].text).citations) for(const value of [c.source,c.version,c.locator,c.capturedAt,...c.quote.split('\n')]) assert.ok(files[3].text.includes(value))
  assert.equal(await notebook.locator('img').count(),0)
  await page.locator('.evidence-new').getByRole('button',{name:'Done',exact:true}).click()
  await page.getByLabel('Open File',{exact:true}).setInputFiles({name:'bad.evidence.json',mimeType:'application/json',buffer:Buffer.from('{"format":"future"}')})
  await page.getByText('Cannot read the complete evidence notebook.').waitFor()
  await page.getByLabel('Open File',{exact:true}).setInputFiles({name:files[2].name,mimeType:'application/json',buffer:Buffer.from(files[2].text)})
  await notebook.getByText('Sources disagree',{exact:true}).waitFor()
  assert.equal(await notebook.locator('blockquote').count(),2)
  console.log('PASS: Artifacts → new notebook by keyboard → cancel → save → add opposing evidence → export; version, timestamp, locator and quote preserved, no executable markup. Native Save dialog was substituted.')
} finally {await app?.close(); await browser?.close(); await close()}
