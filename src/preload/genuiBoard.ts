import { contextBridge, ipcRenderer } from 'electron'

// Standalone sandbox preload: only two narrow capabilities, no generic IPC.
// A real activation in this document is consumed once, during the click task.
let activated = false
let generation = 0
let closed = false
window.addEventListener('click', event => {
  if (closed || !event.isTrusted || !navigator.userActivation.isActive) return
  const mine = ++generation
  activated = true
  setTimeout(() => { if (mine === generation) activated = false }, 0)
}, true)
window.addEventListener('pagehide', () => { closed = true; activated = false }, true)
async function invoke(operation: 'send' | 'draft', text: unknown): Promise<string> {
  if (closed) return 'closed'
  if (!activated) return 'failed'
  activated = false
  if (typeof text !== 'string' || text.length > 256 * 1024 || !text.trim()) return 'failed'
  try {
    const result: unknown = await ipcRenderer.invoke('conduit:genui-board-chat', operation, text)
    return result === 'drafted' || result === 'blocked' || result === 'closed' || result === 'failed' ? result : 'unknown'
  } catch { return 'unknown' }
}
contextBridge.exposeInMainWorld('hermes', {
  send: (text: unknown) => invoke('send', text),
  draft: (text: unknown) => invoke('draft', text)
})
