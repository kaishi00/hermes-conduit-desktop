'use strict';
// Bounded structural/dimension preflight, NOT a complete image decoder.
// Never invoke nativeImage or decode untrusted image bytes in the main process.
const LIMIT=Object.freeze({bytes:2*1024*1024,edge:4096,pixels:8*1024*1024,parts:4096});
const bad=(why)=>{throw new Error('raster:'+why)};
function dimensions(w,h){if(!Number.isSafeInteger(w)||!Number.isSafeInteger(h)||w<1||h<1||w>LIMIT.edge||h>LIMIT.edge||w*h>LIMIT.pixels)bad('dimensions');return {width:w,height:h}}
const sig=Buffer.from([137,80,78,71,13,10,26,10]);
const crcTable=Uint32Array.from({length:256},(_,i)=>{for(let j=0;j<8;j++)i=(i&1)?(0xedb88320^(i>>>1)):(i>>>1);return i>>>0});
function crc32(b){let c=0xffffffff;for(const x of b)c=crcTable[(c^x)&255]^(c>>>8);return (c^0xffffffff)>>>0}
function png(b){
 if(b.length<45||!b.subarray(0,8).equals(sig))bad('png-signature');
 let p=8,n=0,d,depth,color,plte=false,trns=false,idat=0,afterIdat=false,seen=new Set();
 const ancillary=new Map([['sRGB',1],['gAMA',4],['cHRM',32],['pHYs',9]]);
 while(p<b.length){
  if(++n>LIMIT.parts||p+12>b.length)bad('png-chunk');
  const len=b.readUInt32BE(p),end=p+12+len;if(end>b.length)bad('png-length');
  const type=b.toString('latin1',p+4,p+8),start=p+8;
  if(crc32(b.subarray(p+4,end-4))!==b.readUInt32BE(end-4))bad('png-crc');
  if(n===1&&type!=='IHDR')bad('png-header');
  if(type==='IHDR'){
   if(n!==1||len!==13)bad('png-header');d=dimensions(b.readUInt32BE(start),b.readUInt32BE(start+4));depth=b[start+8];color=b[start+9];
   if(!({0:[1,2,4,8,16],2:[8,16],3:[1,2,4,8],4:[8,16],6:[8,16]}[color]||[]).includes(depth)||b[start+10]!==0||b[start+11]!==0||b[start+12]>1)bad('png-format');
  }else if(type==='PLTE'){
   if(plte||idat||trns||[0,4].includes(color)||!len||len%3||len>768||(color===3&&len/3>2**depth))bad('png-palette');plte=len/3;
  }else if(type==='tRNS'){
   if(trns||idat||!((color===0&&len===2)||(color===2&&len===6)||(color===3&&plte&&len>0&&len<=plte)))bad('png-transparency');trns=true;
  }else if(type==='IDAT'){
   if(afterIdat||(color===3&&!plte))bad('png-idat');idat+=len;
  }else if(type==='IEND'){
   if(len||!idat||end!==b.length)bad('png-end');return d;
  }else if(ancillary.has(type)){
   if(idat||seen.has(type)||len!==ancillary.get(type)||(plte&&type!=='pHYs'))bad('png-metadata');seen.add(type);
  }else bad('png-unsupported'); // Includes APNG and compressed/text metadata.
  if(type!=='IDAT'&&idat)afterIdat=true;p=end;
 }
 bad('png-end');
}
function jpeg(b){
 if(b.length<4||b[0]!==255||b[1]!==216)bad('jpeg-signature');
 let p=2,parts=0,d,scans=0,entropy=false;
 while(p<b.length){
  if(entropy){
   // Byte stuffing and restart markers are not segment boundaries.
   while(p<b.length){if(b[p++]!==255)continue;const at=p-1;while(p<b.length&&b[p]===255)p++;if(p>=b.length)bad('jpeg-entropy');const v=b[p++];if(v===0||(v>=208&&v<=215))continue;p=at;entropy=false;break;}
   if(entropy)bad('jpeg-end');
  }
  if(++parts>LIMIT.parts||b[p++]!==255)bad('jpeg-marker');while(p<b.length&&b[p]===255)p++;if(p>=b.length)bad('jpeg-marker');const m=b[p++];
  if(m===217){if(!d||!scans||p!==b.length)bad('jpeg-end');return d;}
  if(p+2>b.length)bad('jpeg-length');const len=b.readUInt16BE(p),start=p+2,end=p+len;if(len<2||end>b.length)bad('jpeg-length');
  if(m===192||m===194){
   if(d||len<11||b[start]!==8)bad('jpeg-frame');const c=b[start+5];if(![1,3].includes(c)||len!==8+3*c)bad('jpeg-components');d=dimensions(b.readUInt16BE(start+3),b.readUInt16BE(start+1));
  }else if(m===218){
   if(!d||len<8||![1,2,3].includes(b[start])||len!==6+2*b[start]||++scans>128)bad('jpeg-scan');entropy=true;
  }else if([196,219,221].includes(m)|| (m>=224&&m<=239)||m===254){
   if(m===221&&len!==4)bad('jpeg-restart');
  }else bad('jpeg-unsupported'); // No DNL, hierarchy, arithmetic, other SOF, concatenation.
  p=end;
 }
 bad('jpeg-end');
}
function webp(b){
 if(b.length<20||b.toString('latin1',0,4)!=='RIFF'||b.toString('latin1',8,12)!=='WEBP'||b.readUInt32LE(4)+8!==b.length)bad('webp-signature');
 let p=12,n=0,canvas,d,alpha=false,flags=0,lossless=false,losslessAlpha=false;
 while(p<b.length){
  if(++n>LIMIT.parts||p+8>b.length)bad('webp-chunk');const t=b.toString('latin1',p,p+4),len=b.readUInt32LE(p+4),s=p+8,end=s+len,next=end+(len&1);if(next>b.length||(len&1&&b[end]!==0))bad('webp-length');
  if(t==='VP8X'){
   if(n!==1||len!==10||(b[s]&~16)||b[s+1]||b[s+2]||b[s+3])bad('webp-extended');flags=b[s];canvas=dimensions(b.readUIntLE(s+4,3)+1,b.readUIntLE(s+7,3)+1);
  }else if(t==='ALPH'){
   if(!canvas||!(flags&16)||alpha||d||len<2)bad('webp-alpha');alpha=true;
  }else if(t==='VP8 '){
   if(d||len<10||(b[s]&1)||b[s+3]!==157||b[s+4]!==1||b[s+5]!==42)bad('webp-vp8');d=dimensions(b.readUInt16LE(s+6)&0x3fff,b.readUInt16LE(s+8)&0x3fff);
  }else if(t==='VP8L'){
   if(d||alpha||len<5||b[s]!==47)bad('webp-vp8l');const v=b.readUInt32LE(s+1);if(v>>>29)bad('webp-version');lossless=true;losslessAlpha=Boolean((v>>>28)&1);d=dimensions((v&16383)+1,((v>>>14)&16383)+1);
  }else bad('webp-unsupported'); // Includes animation, metadata and unknown chunks.
  p=next;
 }
 if(!d||(canvas&&(canvas.width!==d.width||canvas.height!==d.height||Boolean(flags&16)!==(lossless?losslessAlpha:alpha))))bad('webp-canvas');return d;
}
function inspectRaster(mime,bytes){
 if(!Buffer.isBuffer(bytes)||bytes.length<1||bytes.length>LIMIT.bytes)bad('size');
 const parser=({'image/png':png,'image/jpeg':jpeg,'image/webp':webp})[mime];if(!['image/png','image/jpeg','image/webp'].includes(mime)||typeof parser!=='function')bad('mime');
 return {mime,...parser(bytes)};
}
export {inspectRaster,LIMIT,crc32};
