import { describe,expect,it } from 'vitest'
import { zipSync } from 'fflate'
import { readOfficeZip } from '../src/renderer/src/state/officeReviewZip'
const open=(bytes:Uint8Array)=>readOfficeZip(bytes,n=>/^[a-z]\.xml$/.test(n))
const valid=(n=10000)=>zipSync({'a.xml':new Uint8Array(n).fill(97),'b.xml':new Uint8Array(30).fill(98)})
const mutate=(archive:Uint8Array, operation:(v:DataView, central:number)=>void)=>{
  const b=archive.slice(), v=new DataView(b.buffer), central=v.getUint32(b.length-6,true);operation(v,central);return b
}
describe('Office ZIP admission',()=>{
  it('retains the exact bytes and supports stored and compressed entries',()=>{
    for(const level of [0,1,9] as const){const data=new Uint8Array(200000).fill(7);expect(open(zipSync({'a.xml':data},{level}))['a.xml']).toEqual(data)}
  })
  it('refuses actual output exceeding forged declared size in both local and central metadata',()=>{
    const archive=valid(8*1024*1024)
    expect(()=>open(mutate(archive,(v,c)=>{v.setUint32(22,16,true);v.setUint32(c+24,16,true)}))).toThrow()
  })
  it('refuses stored bytes bigger than a forged declared size',()=>{
    const archive=zipSync({'a.xml':new Uint8Array(10000)},{level:0})
    expect(()=>open(mutate(archive,(v,c)=>{v.setUint32(22,1,true);v.setUint32(c+24,1,true)}))).toThrow()
  })
  it('refuses declared size over bound and incorrect checksum',()=>{
    for(const [a,b,value] of [[22,24,4*1024*1024+1],[14,16,99]] as const)expect(()=>open(mutate(valid(),(v,c)=>{v.setUint32(a,value,true);v.setUint32(c+b,value,true)}))).toThrow()
  })
  it('refuses archive trailing data, overlapping entries, different local names, and inconsistent sizes',()=>{
    const base=valid()
    const tail=new Uint8Array(base.length+1);tail.set(base);expect(()=>open(tail)).toThrow()
    const overlap=mutate(base,(v,c)=>{const second=c+46+v.getUint16(c+28,true);v.setUint32(second+42,0,true)})
    expect(()=>open(overlap)).toThrow()
    expect(()=>open(mutate(base,v=>v.setUint8(30,99)))).toThrow()
    expect(()=>open(mutate(base,v=>v.setUint32(22,17,true)))).toThrow()
  })
  it('refuses unsupported, excessive expanded size and count',()=>{
    expect(()=>open(zipSync({'payload.bin':new Uint8Array(1)}))).toThrow()
    expect(()=>open(valid(4*1024*1024+1))).toThrow()
    const entries=Object.fromEntries('abcde'.split('').map(c=>[c+'.xml',new Uint8Array(4*1024*1024)]))
    expect(()=>open(zipSync(entries))).toThrow()
  })
})
