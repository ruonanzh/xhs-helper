import { app, BrowserWindow, ipcMain, session, shell } from 'electron'
import { join } from 'path'
import {
  AppSettings,
  CaptureState,
  IPC,
  LiveEvent,
  SelectorConfig
} from '@shared/types'
import { settingsStore } from './store'

const isDev = !app.isPackaged
const CAPTURE_PARTITION = 'persist:xhs'
// 伪装成常见桌面浏览器，降低被识别为自动化的概率
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'

let controlWindow: BrowserWindow | null = null
let overlayWindow: BrowserWindow | null = null
let captureWindow: BrowserWindow | null = null

let captureState: CaptureState = { status: 'idle', url: '' }
let saveBoundsTimer: NodeJS.Timeout | null = null

function rendererUrl(htmlName: string): { url?: string; file?: string } {
  if (isDev && process.env['ELECTRON_RENDERER_URL']) {
    return { url: `${process.env['ELECTRON_RENDERER_URL']}/${htmlName}` }
  }
  return { file: join(__dirname, `../renderer/${htmlName}`) }
}

function loadRenderer(win: BrowserWindow, htmlName: string): void {
  const target = rendererUrl(htmlName)
  if (target.url) win.loadURL(target.url)
  else if (target.file) win.loadFile(target.file)
}

function broadcast(channel: string, payload: unknown): void {
  for (const w of [controlWindow, overlayWindow]) {
    if (w && !w.isDestroyed()) w.webContents.send(channel, payload)
  }
}

function setCaptureState(next: Partial<CaptureState>): void {
  captureState = { ...captureState, ...next }
  broadcast(IPC.captureStatus, captureState)
}

// ----------------------- 窗口创建 -----------------------

function createControlWindow(): void {
  controlWindow = new BrowserWindow({
    width: 460,
    height: 720,
    minWidth: 380,
    minHeight: 520,
    title: '小红书直播助手',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true
    }
  })

  controlWindow.on('closed', () => {
    controlWindow = null
  })

  controlWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url)
    return { action: 'deny' }
  })

  loadRenderer(controlWindow, 'control.html')
}

function createOverlayWindow(): void {
  const s = settingsStore.get().overlay
  overlayWindow = new BrowserWindow({
    width: s.width,
    height: s.height,
    x: s.x,
    y: s.y,
    frame: false,
    transparent: true,
    resizable: true,
    alwaysOnTop: s.alwaysOnTop,
    skipTaskbar: true,
    hasShadow: false,
    minWidth: 220,
    minHeight: 160,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true
    }
  })

  applyAlwaysOnTop(s.alwaysOnTop)
  overlayWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  applyClickThrough(s.clickThrough)

  const persist = (): void => {
    if (!overlayWindow || overlayWindow.isDestroyed()) return
    const b = overlayWindow.getBounds()
    if (saveBoundsTimer) clearTimeout(saveBoundsTimer)
    saveBoundsTimer = setTimeout(() => {
      settingsStore.set({
        overlay: { ...settingsStore.get().overlay, x: b.x, y: b.y, width: b.width, height: b.height }
      })
    }, 400)
  }
  overlayWindow.on('move', persist)
  overlayWindow.on('resize', persist)
  overlayWindow.on('closed', () => {
    overlayWindow = null
  })

  loadRenderer(overlayWindow, 'overlay.html')
}

function applyClickThrough(enabled: boolean): void {
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    overlayWindow.setIgnoreMouseEvents(enabled, { forward: true })
  }
}

function applyAlwaysOnTop(enabled: boolean): void {
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    overlayWindow.setAlwaysOnTop(enabled, 'screen-saver')
  }
}

function createCaptureWindow(): void {
  const ses = session.fromPartition(CAPTURE_PARTITION)
  ses.setUserAgent(UA)

  captureWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    show: false,
    title: '抓取窗口（隐藏）',
    webPreferences: {
      preload: join(__dirname, '../preload/capture.js'),
      partition: CAPTURE_PARTITION,
      sandbox: false,
      contextIsolation: true,
      backgroundThrottling: false
    }
  })

  captureWindow.webContents.setUserAgent(UA)

  captureWindow.webContents.on('did-start-loading', () => setCaptureState({ status: 'loading' }))
  captureWindow.webContents.on('did-finish-load', () => {
    setCaptureState({ status: 'ready', url: captureWindow?.webContents.getURL() ?? '' })
  })
  captureWindow.webContents.on('did-fail-load', (_e, code, desc) => {
    if (code === -3) return // ERR_ABORTED（正常跳转）
    setCaptureState({ status: 'error', message: `${code} ${desc}` })
  })

  captureWindow.on('close', (e) => {
    // 关闭抓取窗只隐藏，避免误关导致断流
    if (!isQuitting) {
      e.preventDefault()
      captureWindow?.hide()
    }
  })
  captureWindow.on('closed', () => {
    captureWindow = null
  })

  const url = settingsStore.get().url
  if (url) {
    setCaptureState({ url })
    captureWindow.loadURL(url, { userAgent: UA })
  }
}

let isQuitting = false

// ----------------------- IPC -----------------------

function registerIpc(): void {
  ipcMain.handle(IPC.getSettings, () => settingsStore.get())

  ipcMain.handle(IPC.setSettings, (_e, partial: Partial<AppSettings>) => {
    const next = settingsStore.set(partial)
    // 同步应用与悬浮窗相关的设置
    if (partial.overlay && typeof partial.overlay.clickThrough === 'boolean') {
      applyClickThrough(partial.overlay.clickThrough)
    }
    if (partial.overlay && typeof partial.overlay.alwaysOnTop === 'boolean') {
      applyAlwaysOnTop(partial.overlay.alwaysOnTop)
    }
    broadcast(IPC.getSettings, next)
    return next
  })

  ipcMain.handle(IPC.setSelectors, (_e, selectors: SelectorConfig) => {
    const next = settingsStore.set({ selectors })
    // 通知抓取窗重新读取选择器
    captureWindow?.webContents.reload()
    return next
  })

  ipcMain.handle(IPC.captureGetSelectors, () => settingsStore.get().selectors)

  ipcMain.handle(IPC.loadUrl, (_e, url: string) => {
    settingsStore.set({ url })
    if (!captureWindow || captureWindow.isDestroyed()) createCaptureWindow()
    setCaptureState({ status: 'loading', url, message: undefined })
    captureWindow?.loadURL(url, { userAgent: UA })
    return captureState
  })

  ipcMain.handle(IPC.reload, () => {
    captureWindow?.webContents.reload()
    return captureState
  })

  ipcMain.handle(IPC.showCapture, () => {
    if (!captureWindow || captureWindow.isDestroyed()) createCaptureWindow()
    captureWindow?.show()
    captureWindow?.focus()
  })

  ipcMain.handle(IPC.hideCapture, () => {
    captureWindow?.hide()
  })

  ipcMain.handle(IPC.overlaySetIgnoreMouse, (_e, enabled: boolean) => {
    applyClickThrough(enabled)
    settingsStore.set({ overlay: { ...settingsStore.get().overlay, clickThrough: enabled } })
  })

  ipcMain.handle(IPC.overlayResetPosition, () => {
    if (overlayWindow && !overlayWindow.isDestroyed()) {
      overlayWindow.setBounds({ x: 80, y: 80, width: 360, height: 520 })
    }
  })

  // 来自抓取窗 preload 的事件 -> 广播给悬浮窗与控制窗
  ipcMain.on(IPC.captureEvent, (_e, event: LiveEvent) => {
    broadcast(IPC.liveEvent, event)
  })

  ipcMain.on(IPC.captureRawNode, (_e, html: string) => {
    broadcast(IPC.rawNode, html)
  })

  ipcMain.on(IPC.captureStatus, (_e, state: Partial<CaptureState>) => {
    setCaptureState(state)
  })
}

// ----------------------- 生命周期 -----------------------

app.whenReady().then(() => {
  registerIpc()
  createControlWindow()
  createOverlayWindow()
  createCaptureWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createControlWindow()
      createOverlayWindow()
      createCaptureWindow()
    }
  })
})

app.on('before-quit', () => {
  isQuitting = true
})

app.on('window-all-closed', () => {
  app.quit()
})
