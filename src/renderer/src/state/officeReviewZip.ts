import { Inflate } from 'fflate'

const LIMIT = 4 * 1024 * 1024
const TOTAL = 4 * LIMIT
const requireValid = (valid: unknown) => { if (!valid) throw new Error('unsupported-office-file') }
const crcTable = Uint32Array.from({length:256},(_,n)=>{
  for(let b=0;b<8;b++)n=(n>>>1)^((n&1)?0xedb88320:0)
  return n>>>0
})
const crc = (data:Uint8Array) => {
  let x=0xffffffff
  for(const n of data)x=(x>>>8)^crcTable[(x^n)&255]!
  return (x^0xffffffff)>>>0
}

/** Strict bounded subset of ordinary ZIP: no ZIP64, descriptors, encryption, duplicate or overlapping parts.
 * Check local/central lengths before expanding; cap *actual* output per stream, not attacker-declared lengths.
 * fflate's unzipSync uses declared size as its output buffer and can silently truncate malformed DEFLATE streams.
 */
export function readOfficeZip(input:Uint8Array, allowed:(name:string)=>boolean):Record<string,Uint8Array> {
  requireValid(input.length>=22 && input.length<=LIMIT)
  const v=new DataView(input.buffer,input.byteOffset,input.byteLength)
  const u16=(n:number)=>v.getUint16(n,true), u32=(n:number)=>v.getUint32(n,true)
  let end=input.length-22
  while(end>=0 && (u32(end)!==0x06054b50 || end+22+u16(end+20)!==input.length))end--
  requireValid(end>=0 && u16(end+4)===0 && u16(end+6)===0)
  const count=u16(end+10), start=u32(end+16)
  requireValid(count>0 && count<=256 && u16(end+8)===count && start+u32(end+12)===end)
  const spans:Array<[number,number]>=[], files:Record<string,Uint8Array>=Object.create(null)
  const decoder=new TextDecoder('utf-8',{fatal:true})
  let total=0,at=start
  for(let i=0;i<count;i++) {
    requireValid(at+46<=end && u32(at)===0x02014b50 && u16(at+34)===0)
    const flags=u16(at+8),method=u16(at+10),checksum=u32(at+16),size=u32(at+20),expanded=u32(at+24)
    const length=u16(at+28),extra=u16(at+30),comment=u16(at+32),local=u32(at+42),next=at+46+length+extra+comment
    requireValid((flags&~0x806)===0 && (method===0 || method===8) && length>0 && length<=256 && next<=end)
    const name=decoder.decode(input.subarray(at+46,at+46+length))
    requireValid(allowed(name) && !Object.hasOwn(files,name) && expanded<=LIMIT)
    total+=expanded;requireValid(total<=TOTAL)
    requireValid(local+30<=start && u32(local)===0x04034b50 && u16(local+6)===flags && u16(local+8)===method)
    requireValid(u32(local+14)===checksum && u32(local+18)===size && u32(local+22)===expanded && u16(local+26)===length)
    const payload=local+30+length+u16(local+28),stop=payload+size
    requireValid(stop<=start && decoder.decode(input.subarray(local+30,local+30+length))===name)
    requireValid(!spans.some(([a,b])=>local<b&&stop>a));spans.push([local,stop]);at=next
    const compressed=input.subarray(payload,stop), out=new Uint8Array(expanded)
    if(method===0){requireValid(size===expanded);out.set(compressed)}
    else {
      requireValid(size>0)
      let written=0,finished=false
      const inflate=new Inflate((chunk,final)=>{
        requireValid(written+chunk.length<=expanded)
        out.set(chunk,written);written+=chunk.length;finished=final
      })
      // One bounded input chunk can expand to at most ~1 MiB under DEFLATE's length/distance coding.
      for(let n=0;n<size;n+=1024)inflate.push(compressed.subarray(n,n+1024),n+1024>=size)
      requireValid(finished && written===expanded)
    }
    requireValid(crc(out)===checksum);files[name]=out
  }
  requireValid(at===end)
  // Reject unlisted data / extra local records between entries rather than discarding them from a copy.
  spans.sort((a,b)=>a[0]-b[0]);let last=0
  for(const [a,b] of spans){requireValid(a===last);last=b}
  requireValid(last===start)
  return files
}
