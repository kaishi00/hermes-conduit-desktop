import { ipcRenderer, type IpcRendererEvent } from 'electron'
import { IPC, type ConduitApi } from '../shared/ipc'

/** Used only by the trusted application preload, never the board window. */
export const genuiApi: Pick<ConduitApi, 'genuiFocus' | 'genuiOpen' | 'genuiClose' | 'onGenuiDraft' | 'genuiDraftAck' | 'genuiLayout' | 'onGenuiHeight' | 'onGenuiInlineClosed'> = {
  genuiFocus: (focus, epoch) => ipcRenderer.send(IPC.genuiFocus, focus, epoch),
  onGenuiDraft: listener => {
    const receive = (_event: IpcRendererEvent, request: Parameters<typeof listener>[0]) => listener(request)
    ipcRenderer.on(IPC.genuiDraftRequest, receive)
    return () => { ipcRenderer.removeListener(IPC.genuiDraftRequest, receive) }
  },
  genuiDraftAck: (id, inserted) => ipcRenderer.send(IPC.genuiDraftAck, id, inserted),
  genuiOpen: (request, theme, inline, remoteImages) => ipcRenderer.invoke(IPC.genuiOpen, request, theme, inline, remoteImages),
  genuiLayout: (token, slot) => ipcRenderer.send(IPC.genuiLayout, token, slot),
  onGenuiHeight: listener => {
    const receive = (_event: IpcRendererEvent, token: string, height: number) => listener(token, height)
    ipcRenderer.on(IPC.genuiHeight, receive)
    return () => { ipcRenderer.removeListener(IPC.genuiHeight, receive) }
  },
  onGenuiInlineClosed: listener => {
    const receive = (_event: IpcRendererEvent, token: string) => listener(token)
    ipcRenderer.on(IPC.genuiInlineClosed, receive)
    return () => { ipcRenderer.removeListener(IPC.genuiInlineClosed, receive) }
  },
  genuiClose: token => ipcRenderer.send(IPC.genuiClose, token)
}
