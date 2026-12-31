// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { settle } from './hookHarness'
import { appendCitation, emptyNotebook, notebookJson, readNotebook, type Citation } from '../src/renderer/src/state/evidenceNotebook'
const http = vi.fn()
vi.mock('../src/renderer/src/gateway', () => ({ gateway: { http: (...args: unknown[]) => http(...args) }, GatewayError: class extends Error {} }))
const save = vi.fn<(_name: string, _bytes: ArrayBuffer) => Promise<boolean>>()
const entry: Citation = { claim: 'Export available', stance: 'supports', source: 'Release note', version: 'v1', locator: '§2', capturedAt: '2026-12-31T01:02:03.000Z', quote: '<img src="https://should-not-load.example/">\nFirst release' }
const initial = appendCitation(emptyNotebook, 'Test notebook', entry)!
const load = async (name: string) => (await import(/* @vite-ignore */ '../src/renderer/src/components/'+name+'.tsx')) as Record<string, unknown>
let host: HTMLElement, root: Root
beforeEach(() => {
  host = document.createElement('div'); document.body.append(host); root=createRoot(host)
  save.mockReset().mockResolvedValue(true)
  Object.assign(window, {conduit:{saveBytes:save}})
  http.mockReset().mockResolvedValue({ok:true,items:[],next_before:null})
})
afterEach(() => { act(() => root.unmount()); host.remove() })
async function page(profile='default') {
  const { ArtifactsPanel } = await load('ArtifactsPanel')
  act(() => root.render(createElement(ArtifactsPanel as never,{page:true, profile, sessionIds:[]} as never)))
  await settle()
}
async function staged(raw: string, name='fixture.evidence.json') {
  const { FileViewer }=await load('FileViewer')
  const file={ staged: { name, mime:'application/json', base64:Buffer.from(raw).toString('base64') } }
  act(()=>root.render(createElement(FileViewer as never,{file,name,onClose:()=>{}} as never)))
  await settle()
}
function fill(form: HTMLFormElement, name: string, value: string) {
  const field=form.elements.namedItem(name) as HTMLInputElement; field.value=value
}
function enter(form: HTMLFormElement, stance='supports', quote=entry.quote) {
  for(const [key,value] of Object.entries({title:'Test notebook',claim:entry.claim,source:entry.source,version:'v2',locator:'§4',stance,quote})) fill(form,key,value)
}
async function submit(form: HTMLFormElement) {
  act(()=>{form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}))})
  await settle()
}
it('creates from Artifacts, retains a cancelled entry, saves conflicting evidence and clears on profile change',async()=>{
  await page()
  const details=host.querySelector<HTMLDetailsElement>('details.evidence-new')!
  act(()=>{details.open=true;details.dispatchEvent(new Event('toggle'))})
  await settle()
  act(()=>Array.from(host.querySelectorAll('button')).find(b=>b.textContent==='New evidence notebook')!.click()); await settle()
  const form=host.querySelector('form')!
  enter(form)
  save.mockResolvedValueOnce(false)
  await submit(form)
  expect(host.querySelector('h4')).toBeNull()
  expect((form.elements.namedItem('claim') as HTMLInputElement).value).toBe(entry.claim)
  await submit(form)
  expect(host.querySelector('h4')?.textContent).toBe(entry.claim)
  enter(form,'challenges','Not supported in this build.')
  await submit(form)
  const stored=readNotebook(new TextDecoder().decode(save.mock.calls.at(-1)![1]))!
  expect(stored.citations.map(e=>e.stance)).toEqual(['supports','challenges'])
  expect(host.textContent).toContain('Sources disagree')
  expect(host.querySelector('img[src*="should-not-load"]')).toBeNull()
  await page('other')
  expect(host.querySelector('h4')).toBeNull()
  expect(http.mock.calls.every(([method]) => method === 'GET')).toBe(true)
})
it('opens the staged, unsent file, exports every source as inert plain text and handles write failure without modifying it',async()=>{
  await staged(notebookJson(initial))
  expect(document.body.textContent).toContain(entry.claim)
  expect(document.querySelector('img[src*="should-not-load"]')).toBeNull()
  const button=Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Export evidence as text…')!
  save.mockRejectedValueOnce(new Error('disk full'))
  act(()=>button.click()); await settle()
  expect(document.body.textContent).toContain('Your entries are unchanged')
  act(()=>button.click()); await settle()
  const [name, data]=save.mock.calls.at(-1)!
  expect(name).toBe('Test notebook.sources.txt')
  expect(new TextDecoder().decode(data)).toContain('['+'1] supports — Release note\nVersion: v1 | Location: §2 | Captured: 2026-12-31T01:02:03.000Z')
  expect(http).not.toHaveBeenCalled()
})
it('does not offer a falsely complete notebook or export when the JSON schema is newer',async()=>{
  await staged(notebookJson(initial).replace('/v1','/v2'))
  expect(document.querySelector('pre')?.textContent).toContain('/v2')
  expect(document.body.textContent).toContain('Cannot read the complete evidence notebook')
  expect(document.body.textContent).not.toContain('Export evidence as text')
})
it('opens the same host artifact through its existing per-profile read route',async()=>{
  const path='/docs/review.evidence.json'
  http.mockImplementation(async(_method: string,uri: string)=>uri.includes('read-text') ? {text:notebookJson(initial)} :
    uri.includes('/capabilities') ? {ok:true,capabilities:['artifacts']} :
    {ok:true,items:[{kind:'document',source:'written',session_id:'s1',session_title:'Chat',message_id:1,timestamp:9000,path,exists:true}],next_before:null})
  await page('lab')
  const row=host.querySelector<HTMLButtonElement>('.artifact-row .artifact-main')!
  act(()=>row.click()); await settle()
  // Host JSON is configuration-like. Retain the app's deliberate reveal, even for a recognized notebook.
  expect(host.textContent).toContain('Contents Hidden')
  expect(host.textContent).not.toContain(entry.claim)
  const reveal = Array.from(host.querySelectorAll('button')).find(b => b.textContent === 'Reveal Contents')!
  act(()=>reveal.click()); await settle()
  expect(host.querySelector('.ws-viewer h4')?.textContent).toBe(entry.claim)
  expect(http.mock.calls.find(([m,u])=>m==='GET'&&String(u).includes('read-text'))?.[1]).toContain('profile=lab')
  expect(http.mock.calls.every(([m])=>m==='GET')).toBe(true)
})
it('draws source URLs including javascript schemes as inert text without an anchor or host read',async()=>{
  const source = 'javascript:alert("not executable")'
  const notebook = appendCitation(emptyNotebook,'Source check',{...entry,source})!
  await staged(notebookJson(notebook))
  expect(document.body.textContent).toContain(source)
  expect(document.querySelector('a[href^="javascript:"]')).toBeNull()
  expect(document.querySelector('iframe')).toBeNull()
  expect(http).not.toHaveBeenCalled()
  const exportButton=Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Export evidence as text…')!
  act(()=>exportButton.click()); await settle()
  expect(new TextDecoder().decode(save.mock.calls.at(-1)![1])).toContain(source)
})
