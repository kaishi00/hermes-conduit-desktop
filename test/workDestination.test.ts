import { describe, expect, it } from 'vitest'
import { reachableWork, type SelectedWork, type WorkBot, type WorkChat } from '../src/renderer/src/state/workSide'

const AIR = 'https://air.example', PRO = 'https://pro.example'
const row = (r: string, id: string): WorkChat => ({ ref: r, sessionId: id, title: 'Replay', tone: 'working', note: '', going: true, pinned: false, at: 0 })
const own: WorkBot = { profile: 'coach', botName: 'Coach', chats: [row('W1','s1')] }
const pro: WorkBot = { ...own, host: PRO, sessions: ['s1','archived'] }
const target: SelectedWork = { host: PRO, profile: 'coach', sessionId: 's1', ref: 'W1' }
const route = (w = target, state = 'live', bots = [own, pro], online = true) => reachableWork(w, {host:AIR, connected:online}, [{url:PRO,state}], bots)

describe('existing Work destination', () => {
  it('requires an explicit live dashboard, owning profile, ref and session; no fallback by title', () => {
    expect(route()).toBe(true)
    for (const patch of [{host:''},{host:'https://other.example'},{profile:'qa'},{ref:'W2'},{sessionId:'s2'},{sessionId:''}]) expect(route({...target,...patch})).toBe(false)
    for (const state of ['connecting','down','signIn']) expect(route(target,state)).toBe(false)
    expect(route(target,'live',[own])).toBe(false)
    expect(route({...target,host:AIR},'live',[own,pro],false)).toBe(false)
  })
  it('honors an archived session only if that profile and host list its exact id', () => {
    expect(route({...target,ref:'',sessionId:'archived'})).toBe(true)
    expect(route({...target,host:AIR,ref:'',sessionId:'archived'})).toBe(false)
  })
  it('does not guess which item survived a changed, stale or ambiguous roster', () => {
    expect(route(target,'live',[own,pro,pro])).toBe(false)
    for (const chats of [[row('W1','new')],[row('W2','s1')],[row('W1','s1'),row('W2','s1')]]) expect(route(target,'live',[own,{...pro,chats}])).toBe(false)
  })
})
