import { contextBridge, ipcRenderer, webUtils } from 'electron'

contextBridge.exposeInMainWorld('bridge', {
  invoke: (channel: string, ...args: unknown[]) => ipcRenderer.invoke(channel, ...args),
  platform: process.platform,
  pathForFile: (f: File) => webUtils.getPathForFile(f),
  /** subscribe to progress events pushed from the main process; returns an unsubscribe function */
  on: (channel: string, cb: (payload: unknown) => void) => {
    if (!channel.startsWith('progress:')) throw new Error(`Not an event channel: ${channel}`)
    const listener = (_e: unknown, payload: unknown): void => cb(payload)
    ipcRenderer.on(channel, listener)
    return () => ipcRenderer.removeListener(channel, listener)
  }
})
