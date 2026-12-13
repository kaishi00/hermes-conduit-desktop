'use strict';
// Bounded HTTPS transport used by the isolated GenUI image policy.
import https from 'node:https';
import tls from 'node:tls';
import net from 'node:net';
import {Resolver} from 'node:dns/promises';
const LIMIT = Object.freeze({bytes: 2*1024*1024, deadline: 8000, active: 3, attempts: 32});
const reject = reason => { throw new Error(reason); };
const blocked = ['0.0.0.0/8','10.0.0.0/8','100.64.0.0/10','127.0.0.0/8','169.254.0.0/16','172.16.0.0/12','192.0.0.0/24','192.0.2.0/24','192.88.99.0/24','192.168.0.0/16','198.18.0.0/15','198.51.100.0/24','203.0.113.0/24','224.0.0.0/3'];
const deny = new net.BlockList();
for (const cidr of blocked) { const [ip,bits]=cidr.split('/'); deny.addSubnet(ip,Number(bits),'ipv4'); }
function publicV4(ip) { return typeof ip==='string' && net.isIP(ip)===4 && !deny.check(ip,'ipv4'); }
function target(raw) {
  if(typeof raw!=='string'||raw.length>2048||/[\x00-\x20\x7f\\]/.test(raw)||!raw.startsWith('https://')) reject('url');
  const u=new URL(raw), h=u.hostname;
  if(u.protocol!=='https:'||u.username||u.password||u.hash||u.port||net.isIP(h)||h.endsWith('.')||h.length>253||!h.includes('.')||!h.split('.').every(x=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(x))||/\.(?:localhost|local|internal|home|lan|test|invalid|example|onion|arpa)$/.test(h)) reject('destination');
  return {hostname:h,path:u.pathname+u.search,url:u.href};
}
function choose(answers) {
  if(!Array.isArray(answers)||!answers.length||answers.length>32||!answers.every(publicV4)) reject('dns-policy');
  return answers[0];
}
async function resolvePublic(host,signal) {
  signal.throwIfAborted();
  const r=new Resolver({timeout:2000,tries:1});
  const cancel=()=>r.cancel();signal.addEventListener('abort',cancel,{once:true});
  try { const a=await r.resolve4(host);signal.throwIfAborted();return a; }
  finally { signal.removeEventListener('abort',cancel); }
}
// Internal transport seam. Tests call it with a private loopback fixture and CA.
// Production wrapper below never supplies either a private address or custom CA/port.
function pinnedGet({hostname,path,address,port=443,ca,signal,maxBytes=LIMIT.bytes}) {
  signal.throwIfAborted();
  return new Promise((resolve,rejectPromise)=>{
    const agent=new https.Agent({keepAlive:false,maxCachedSessions:0,proxyEnv:{}});
    let req,done=false;
    const finish=(err,value)=>{if(done)return;done=true;if(err)req?.destroy();agent.destroy();err?rejectPromise(err):resolve(value);};
    try {
      req=https.request({hostname:address,port,path,method:'GET',agent,signal,servername:hostname,rejectUnauthorized:true,minVersion:'TLSv1.2',checkServerIdentity:(_name,cert)=>tls.checkServerIdentity(hostname,cert),...(ca?{ca}:{}),headers:{Host:hostname,Accept:'image/png, image/jpeg, image/webp','Accept-Encoding':'identity','User-Agent':'Conduit-GenUI-Image/1'},maxHeaderSize:16384},res=>{
        res.on('error',e=>finish(e));res.on('aborted',()=>finish(new Error('aborted-body')));
        try {
          if(res.statusCode!==200)reject('status');
          if(!res.socket?.authorized||res.socket.remoteAddress!==address)reject('peer');
          for(const name of ['content-type','content-length','content-encoding'])if(res.rawHeaders.filter((v,i)=>i%2===0&&v.toLowerCase()===name).length>1)reject('duplicate-header');
          const mime=res.headers['content-type'];
          if(!['image/png','image/jpeg','image/webp'].includes(mime))reject('mime');
          if(res.headers['content-encoding']&&res.headers['content-encoding']!=='identity')reject('encoding');
          const len=res.headers['content-length'];
          if(len!==undefined&&(!/^\d+$/.test(len)||Number(len)>maxBytes||Number(len)<1))reject('length');
          let size=0;const chunks=[];
          res.on('data',b=>{size+=b.length;if(size>maxBytes)finish(new Error('body-limit'));else chunks.push(b);});
          res.on('end',()=>{if(!size||!res.complete||(len!==undefined&&size!==Number(len)))return finish(new Error('incomplete'));finish(null,{mime,bytes:Buffer.concat(chunks,size)});});
        }catch(e){finish(e);}
      });req.on('error',e=>finish(e));req.end();
    }catch(e){finish(e);}
  });
}
// One instance per document. Admission allowlist must come from validated board data.
// No raw browser request headers, credentials, arbitrary transport options or caller CA.
function createFetcher(allowedUrls,{resolve=resolvePublic,transport=pinnedGet}={}) {
  const allowed=new Set(allowedUrls.map(x=>target(x).url));
  if(allowed.size>LIMIT.attempts)reject('allowlist-limit');
  const owner=new AbortController();let active=0,attempts=0;
  async function load(raw) {
    const t=target(raw);
    if(owner.signal.aborted||!allowed.has(t.url)||active>=LIMIT.active||attempts>=LIMIT.attempts)reject('admission');
    active++;attempts++;
    const signal=AbortSignal.any([owner.signal,AbortSignal.timeout(LIMIT.deadline)]);
    try {
      const address=choose(await resolve(t.hostname,signal));signal.throwIfAborted();
      const result=await transport({hostname:t.hostname,path:t.path,address,signal});signal.throwIfAborted();return result;
    }finally{active--;}
  }
  return {load,revoke:()=>owner.abort(new Error('revoked'))};
}
export {publicV4,target,choose,pinnedGet,createFetcher,LIMIT};
