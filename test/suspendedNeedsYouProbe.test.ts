// @vitest-environment happy-dom
import {test, expect, vi} from 'vitest'
import {act, createElement, Suspense, startTransition} from 'react'
import {createRoot} from 'react-dom/client'
import {settle} from './hookHarness'
import type {GatewayEventMessage} from '../src/shared/ipc'
const http = vi.fn()
vi.mock('../src/renderer/src/gateway', () => ({ gateway: { http: (...args: unknown[]) => http(...args) } }))
import {useWaiting} from '../src/renderer/src/state/useNeedsYou'
import {resetNeedsYou} from '../src/renderer/src/state/needsYou'

test('a suspended uncommitted host render cannot retire the currently visible host reader', async () => {
 resetNeedsYou()
 let listener!: (event: GatewayEventMessage) => void
 ;(window as unknown as {conduit: unknown}).conduit = {onEvent:(fn:typeof listener)=>{listener=fn;return ()=>undefined},onChatGone:()=>()=>undefined}
 http.mockResolvedValue({ok:true,waiting:[{id:'a',kind:'approval',session_ids:['a'],title:'A',summary:'Approve',questions:0,at:10}]})
 const container = document.createElement('div'); const root = createRoot(container)
 const blocked = new Promise<never>(()=>{})
 let attemptedB = false
 const Probe = ({host}:{host:string}) => {
  const model = useWaiting(true,['alpha'],`https://${host}.invalid`,host)
  if (host==='b') {attemptedB=true; throw blocked}
  return createElement('div',null,model.rows.map(r=>r.id).join(','))
 }
 const tree=(host:string)=>createElement(Suspense,{fallback:'suspended'},createElement(Probe,{host}))
 try {
  await act(async()=>root.render(tree('a'))); await settle(); expect(container.textContent).toBe('a')
  await act(async()=>startTransition(()=>root.render(tree('b')))); expect(attemptedB).toBe(true)
  expect(container.textContent).toBe('a')
  http.mockResolvedValue({ok:true,waiting:[]})
  await act(async()=>listener({type:'approval.settled',session_id:'a',payload:{prompt_id:'p'}})); await settle()
  expect(http.mock.calls.length).toBe(2)
  expect(container.textContent).toBe('')
 } finally {await act(async()=>root.unmount())}
})
