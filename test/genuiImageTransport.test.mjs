import { test, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert/strict';
import https from 'node:https';
import { generateKeyPairSync, sign, X509Certificate } from 'node:crypto';
import { publicV4, target, choose, pinnedGet, createFetcher, LIMIT } from '../src/main/image-transport.mjs';
const good='https://photos.example.net/p.png?fixture=1';const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEUlEQVR4nGMQmHkBjhiI4wAAWPIXkYoqJOYAAAAASUVORK5CYII=','base64');
const publicIP='93.184.216.34';
for(const ip of ['0.1.2.3','10.0.0.1','100.64.0.1','127.0.0.1','169.254.169.254','172.16.0.1','192.0.0.9','192.0.2.1','192.88.99.1','192.168.1.1','198.18.0.1','198.51.100.1','203.0.113.1','224.1.1.1','240.0.0.1','255.255.255.255','::1','::ffff:127.0.0.1','2001:4860:4860::8888','127.1','bad'])test('reject address '+ip,()=>assert.equal(publicV4(ip),false));
test('ordinary public IPv4 classification',()=>assert(publicV4(publicIP)));
for(const u of ['http://photos.example.net/x','https://127.1/x','https://2130706433/x','https://0x7f000001/x','https://[::1]/x','https://localhost/x','https://a.local/x','https://a.internal/x','https://photos.example.net:444/x','https://user:pw@photos.example.net/x','https://photos.example.net/x#f','https://photos.example.net./x','https://photos.example.net/\nfoo','https://photos.example.net\\@evil.net/x','https://a/x'])test('reject URL '+JSON.stringify(u),()=>assert.throws(()=>target(u)));
test('valid target',()=>assert.deepEqual(target(good),{hostname:'photos.example.net',path:'/p.png?fixture=1',url:good}));
for(const a of [[],['127.0.0.1'],[publicIP,'10.1.2.3'],[publicIP,'::1'],Array(33).fill(publicIP)])test('reject DNS answer '+JSON.stringify(a),()=>assert.throws(()=>choose(a)));
test('single resolution pins public address and original hostname',async()=>{let calls=0;const f=createFetcher([good],{resolve:async()=>{calls++;return [publicIP]},transport:async opts=>{assert.equal(opts.address,publicIP);assert.equal(opts.hostname,'photos.example.net');assert.equal(opts.path,'/p.png?fixture=1');assert.deepEqual(Object.keys(opts).sort(),['address','hostname','path','signal']);return 'ok'}});assert.equal(await f.load(good),'ok');assert.equal(calls,1)});
test('private DNS never reaches transport',async()=>{let sent=0;const f=createFetcher([good],{resolve:async()=>[publicIP,'127.0.0.1'],transport:async()=>sent++});await assert.rejects(f.load(good),/dns-policy/);assert.equal(sent,0)});
test('not allowlisted never resolves',async()=>{let dns=0;const f=createFetcher([good],{resolve:async()=>{dns++;return [publicIP]}});await assert.rejects(f.load('https://photos.example.net/other'),/admission/);assert.equal(dns,0)});
test('revocation during DNS discards late resolution',async()=>{let release,sent=0;const f=createFetcher([good],{resolve:()=>new Promise(r=>release=r),transport:async()=>sent++});const pending=f.load(good);f.revoke();release([publicIP]);await assert.rejects(pending,/revoked/);assert.equal(sent,0);await assert.rejects(f.load(good),/admission/)});
test('late transport result discarded on revoke',async()=>{let release;const f=createFetcher([good],{resolve:async()=>[publicIP],transport:()=>new Promise(r=>release=r)});const pending=f.load(good);await new Promise(r=>setImmediate(r));f.revoke();release('late');await assert.rejects(pending,/revoked/)});
test('concurrency and lifetime attempt budget',async()=>{const releases=[];const f=createFetcher([good],{resolve:async()=>[publicIP],transport:()=>new Promise(r=>releases.push(r))});const p=Array.from({length:LIMIT.active},()=>f.load(good));await assert.rejects(f.load(good),/admission/);await new Promise(r=>setImmediate(r));releases.forEach(r=>r('ok'));await Promise.all(p);const g=createFetcher([good],{resolve:async()=>[publicIP],transport:async()=>true});for(let i=0;i<LIMIT.attempts;i++)await g.load(good);await assert.rejects(g.load(good),/admission/)});

// In-memory test TLS identity. No checked-in private key, openssl executable,
// OS trust-store changes, or production certificate-verification bypass.
// Minimal DER for one RSA/SHA-256 self-signed leaf with a DNS SAN.
function der(tag, ...parts) {
  const body=Buffer.concat(parts), n=body.length;
  const length=n<128?Buffer.from([n]):n<256?Buffer.from([0x81,n]):Buffer.from([0x82,n>>8,n&255]);
  assert(n<=65535);
  return Buffer.concat([Buffer.from([tag]),length,body]);
}
const seq=(...parts)=>der(0x30,...parts);
const oid=hex=>der(0x06,Buffer.from(hex,'hex'));
function testIdentity() {
  const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
  const alg=seq(oid('2a864886f70d01010b'),der(0x05));
  const name=seq(der(0x31,seq(oid('550403'),der(0x0c,Buffer.from('photos.example.net')))));
  const time=ms=>der(0x18,Buffer.from(new Date(ms).toISOString().replace(/[-:T]/g,'').replace(/\.\d{3}/,'')));
  const now=Date.now();
  const san=der(0xa3,seq(seq(oid('551d11'),der(0x04,seq(der(0x82,Buffer.from('photos.example.net')))))));
  const tbs=seq(der(0xa0,der(0x02,Buffer.from([2]))),der(0x02,Buffer.from([1])),alg,name,seq(time(now-86400000),time(now+86400000)),name,publicKey.export({type:'spki',format:'der'}),san);
  const cert=seq(tbs,alg,der(0x03,Buffer.from([0]),sign('sha256',tbs,privateKey)));
  const ca='-----BEGIN CERTIFICATE-----\n'+cert.toString('base64').match(/.{1,64}/g).join('\n')+'\n-----END CERTIFICATE-----\n';
  assert(new X509Certificate(ca).checkHost('photos.example.net'));
  return {ca,key:privateKey.export({type:'pkcs8',format:'pem'})};
}
let server, ca, port, slowReached;
const hits=[], sockets=new Set();
beforeAll(async()=>{
  const identity=testIdentity(); ca=identity.ca;
  server=https.createServer({key:identity.key,cert:ca},(req,res)=>{hits.push({path:req.url,headers:req.headers,sni:req.socket.servername});switch(req.url){case '/redirect':res.writeHead(302,{Location:'/good'});res.end();break;case '/mime':res.writeHead(200,{'Content-Type':'text/html'});res.end('html');break;case '/gzip':res.writeHead(200,{'Content-Type':'image/png','Content-Encoding':'gzip'});res.end(png);break;case '/large':res.writeHead(200,{'Content-Type':'image/png','Content-Length':99999});res.end();break;case '/stream':res.writeHead(200,{'Content-Type':'image/png'});res.write(Buffer.alloc(40));res.end(Buffer.alloc(40));break;case '/slow':res.writeHead(200,{'Content-Type':'image/png'});res.write(png.subarray(0,8));slowReached?.();break;case '/empty':res.writeHead(200,{'Content-Type':'image/png'});res.end();break;default:res.writeHead(200,{'Content-Type':'image/png','Content-Length':png.length,'Set-Cookie':'fixture=secret'});res.end(png)}});
  server.on('connection',s=>{sockets.add(s);s.on('close',()=>sockets.delete(s))});await new Promise((r,j)=>{server.once('error',j);server.listen(0,'127.0.0.1',r)});
  port=server.address().port;
});
afterAll(async()=>{
  for(const socket of sockets)socket.destroy();
  if(server?.listening)await new Promise(r=>server.close(r));
});
const call=(path,extra={})=>pinnedGet({hostname:'photos.example.net',address:'127.0.0.1',port,path,ca,signal:AbortSignal.timeout(4000),...extra});
test('real local TLS pinned transport fixture listens only on loopback',()=>{
  assert.equal(server.address().address,'127.0.0.1');
  assert(port>0);
});
test('TLS valid certificate, SNI, host and exact bytes',async()=>{const v=await call('/good');assert.deepEqual(v,{mime:'image/png',bytes:png});const h=hits.at(-1);assert.equal(h.sni,'photos.example.net');assert.equal(h.headers.host,'photos.example.net');assert.equal(h.headers['accept-encoding'],'identity');for(const k of ['cookie','authorization','referer','origin','proxy-authorization'])assert.equal(h.headers[k],undefined)});
test('untrusted certificate rejected before HTTP',async()=>{const n=hits.length;await assert.rejects(call('/good',{ca:undefined}),/certificate/i);assert.equal(hits.length,n)});
test('wrong hostname rejected before HTTP',async()=>{const n=hits.length;await assert.rejects(call('/good',{hostname:'wrong.example.net'}),/hostname|altnames/i);assert.equal(hits.length,n)});
test('redirect not followed',async()=>{const n=hits.length;await assert.rejects(call('/redirect'),/status/);assert.deepEqual(hits.slice(n).map(x=>x.path),['/redirect'])});
test('cookie never replayed',async()=>{await call('/good');assert.equal(hits.at(-1).headers.cookie,undefined)});
for(const [path,err,opts] of [['/mime',/mime/,{}],['/gzip',/encoding/,{}],['/large',/length/,{maxBytes:64}],['/stream',/body-limit/,{maxBytes:64}],['/empty',/incomplete/,{}]])test('reject '+path,()=>assert.rejects(call(path,opts),err));
test('deadline cancels stalled response',async()=>{const n=hits.length;await assert.rejects(call('/slow',{signal:AbortSignal.timeout(1200)}),/abort/i);assert.deepEqual(hits.slice(n).map(x=>x.path),['/slow'])});
test('explicit revocation aborts TLS body',async()=>{const c=new AbortController();slowReached=()=>c.abort();try{await assert.rejects(call('/slow',{signal:AbortSignal.any([c.signal,AbortSignal.timeout(4000)])}),/abort/i);assert(c.signal.aborted)}finally{slowReached=undefined}});
test('proxy env not used',async()=>{const saved=process.env.HTTPS_PROXY;process.env.HTTPS_PROXY='http://127.0.0.1:1';try{assert.deepEqual((await call('/good')).bytes,png)}finally{if(saved===undefined)delete process.env.HTTPS_PROXY;else process.env.HTTPS_PROXY=saved}});
