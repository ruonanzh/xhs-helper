import { contextBridge, ipcRenderer } from 'electron'
import { AppSettings, CaptureState, IPC, LiveEvent, SelectorConfig } from '@shared/types'

type Unsub = () => void

const api = {
  // 订阅实时事件
  onLiveEvent(cb: (e: LiveEvent) => void): Unsub {
    const handler = (_: unknown, e: LiveEvent): void => cb(e)
    ipcRenderer.on(IPC.liveEvent, handler)
    return () => ipcRenderer.removeListener(IPC.liveEvent, handler)
  },
  onCaptureStatus(cb: (s: CaptureState) => void): Unsub {
    const handler = (_: unknown, s: CaptureState): void => cb(s)
    ipcRenderer.on(IPC.captureStatus, handler)
    return () => ipcRenderer.removeListener(IPC.captureStatus, handler)
  },
  onRawNode(cb: (html: string) => void): Unsub {
    const handler = (_: unknown, html: string): void => cb(html)
    ipcRenderer.on(IPC.rawNode, handler)
    return () => ipcRenderer.removeListener(IPC.rawNode, handler)
  },
  onSettings(cb: (s: AppSettings) => void): Unsub {
    const handler = (_: unknown, s: AppSettings): void => cb(s)
    ipcRenderer.on(IPC.getSettings, handler)
    return () => ipcRenderer.removeListener(IPC.getSettings, handler)
  },

  // 调用主进程
  getSettings: (): Promise<AppSettings> => ipcRenderer.invoke(IPC.getSettings),
  setSettings: (s: Partial<AppSettings>): Promise<AppSettings> => ipcRenderer.invoke(IPC.setSettings, s),
  setSelectors: (s: SelectorConfig): Promise<AppSettings> => ipcRenderer.invoke(IPC.setSelectors, s),
  loadUrl: (url: string): Promise<CaptureState> => ipcRenderer.invoke(IPC.loadUrl, url),
  reload: (): Promise<CaptureState> => ipcRenderer.invoke(IPC.reload),
  stopCapture: (): Promise<CaptureState> => ipcRenderer.invoke(IPC.stopCapture),
  showCapture: (): Promise<void> => ipcRenderer.invoke(IPC.showCapture),
  hideCapture: (): Promise<void> => ipcRenderer.invoke(IPC.hideCapture),
  quitApp: (): Promise<void> => ipcRenderer.invoke(IPC.quitApp),
  setIgnoreMouse: (enabled: boolean): Promise<void> =>
    ipcRenderer.invoke(IPC.overlaySetIgnoreMouse, enabled),
  resetOverlayPosition: (): Promise<void> => ipcRenderer.invoke(IPC.overlayResetPosition),
  getLogPath: (): Promise<string> => ipcRenderer.invoke(IPC.getLogPath),
  openLogDir: (): Promise<string> => ipcRenderer.invoke(IPC.openLogDir)
}

contextBridge.exposeInMainWorld('api', api)

export type Api = typeof api
