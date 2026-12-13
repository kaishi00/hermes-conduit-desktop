import { declaredImageUrls, createDocumentImages } from './image-document-policy.mjs';
import { LIMIT } from './image-transport.mjs';

// A protocol Request has no Electron webContentsId or webRequest id. Only a
// preceding, exact owner-bound image GET may admit a response. The session is
// dedicated to one document, never shared with an authenticated app session.
// No retries, fallback transport, request-header forwarding or IPC capability.
export function createImageAdmission(boardJson, ownerId, current, factory) {
  if (!Number.isSafeInteger(ownerId) || ownerId < 1 || typeof current !== 'function') throw new Error('Invalid image owner');
  const urls = new Set(declaredImageUrls(boardJson));
  const policy = createDocumentImages(boardJson, { enabled: true, current: live, ...(factory ? {factory} : {}) });
  const tickets = new Map(), burned = new Set();
  let revoked = false, attempts = 0;
  function revoke() {
    if (revoked) return;
    revoked = true; tickets.clear(); burned.clear(); policy.revoke();
  }
  function live() {
    if (revoked) return false;
    try { if (current() === true) return true; } catch {}
    revoke(); return false;
  }
  function admit(d) {
    if (!live() || d.webContentsId !== ownerId || d.resourceType !== 'image' || d.method !== 'GET' ||
        !Number.isSafeInteger(d.id) || !urls.has(d.url) || tickets.has(d.url) || burned.has(d.url) ||
        tickets.size >= LIMIT.active || attempts >= LIMIT.attempts) return false;
    attempts++;
    tickets.set(d.url, { id: d.id, claimed: false, running: false, finished: false });
    return true;
  }
  function finish(d) {
    const t = tickets.get(d.url);
    if (!t || d.id !== t.id || d.webContentsId !== ownerId || d.resourceType !== 'image') return;
    t.finished = true;
    // If the browser cancelled before handler entry, its late callback must
    // never consume a future ticket. Permanently withhold this URL in that case.
    if (!t.claimed) burned.add(d.url);
    if (!t.running) tickets.delete(d.url);
  }
  const denied = () => new Response(null, {status:403, headers:{'Cache-Control':'no-store'}});
  async function respond(req) {
    if (!live() || req.method !== 'GET') return denied();
    const t = tickets.get(req.url);
    if (!t || t.claimed || t.finished) return denied();
    t.claimed = true; t.running = true;
    try {
      const result = await policy.load(req.url);
      if (!live() || t.finished || tickets.get(req.url) !== t) return denied();
      return new Response(new Uint8Array(result.bytes), {headers: {
        'Content-Type':result.mime, 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff', 'Referrer-Policy':'no-referrer'
      }});
    } catch { return denied(); }
    finally {
      t.running = false;
      if (t.finished && tickets.get(req.url) === t) tickets.delete(req.url);
    }
  }
  return Object.freeze({admit, finish, respond, revoke});
}
