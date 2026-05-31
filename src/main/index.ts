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
import { getLogDir, getLogPath, initLogger, log } from './logger'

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

  // 阻止弹出新窗口（保持只在唯一抓取窗里），改为在本窗口内导航
  captureWindow.webContents.setWindowOpenHandler(({ url }) => {
    log(`[NAV] 拦截弹窗 -> 本窗口加载: ${url}`)
    captureWindow?.loadURL(url, { userAgent: UA })
    return { action: 'deny' }
  })

  captureWindow.webContents.on('did-start-loading', () => setCaptureState({ status: 'loading' }))
  captureWindow.webContents.on('did-finish-load', () => {
    const cur = captureWindow?.webContents.getURL() ?? ''
    setCaptureState({ status: 'ready', url: cur })
    log(`[NAV] did-finish-load: ${cur}`)
  })
  captureWindow.webContents.on('did-navigate', (_e, url) => log(`[NAV] did-navigate: ${url}`))
  captureWindow.webContents.on('did-navigate-in-page', (_e, url) =>
    log(`[NAV] did-navigate-in-page: ${url}`)
  )
  captureWindow.webContents.on('did-fail-load', (_e, code, desc, validatedURL) => {
    if (code === -3) return // ERR_ABORTED（正常跳转）
    setCaptureState({ status: 'error', message: `${code} ${desc}` })
    log(`[NAV] did-fail-load: ${code} ${desc} ${validatedURL}`)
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

  // 重新加载“目标直播间”而非当前页，避免页面被导航跑偏后回不来
  ipcMain.handle(IPC.reload, () => {
    const url = settingsStore.get().url
    if (!captureWindow || captureWindow.isDestroyed()) createCaptureWindow()
    if (url) {
      setCaptureState({ status: 'loading', url, message: undefined })
      captureWindow?.loadURL(url, { userAgent: UA })
      log(`[NAV] 手动回到直播间: ${url}`)
    } else {
      captureWindow?.webContents.reload()
    }
    return captureState
  })

  // 停止抓取：把抓取窗导航到空白页（卸载小红书页面，MutationObserver 与轮询随之停止），
  // 隐藏窗口并把状态置为 idle。再次点击“加载并抓取”可重新开始。
  ipcMain.handle(IPC.stopCapture, () => {
    if (captureWindow && !captureWindow.isDestroyed()) {
      captureWindow.webContents.stop()
      captureWindow.loadURL('about:blank')
      captureWindow.hide()
    }
    setCaptureState({ status: 'idle', url: '', message: undefined })
    log('[CAPTURE] 已停止抓取')
    return captureState
  })

  // 退出整个应用（dev 模式下 electron 退出会连带结束 electron-vite/dev server）
  ipcMain.handle(IPC.quitApp, () => {
    log('[APP] 用户请求退出应用')
    isQuitting = true
    app.quit()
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
    const extra =
      event.type === 'stats'
        ? ` | online=${event.online ?? '-'} total=${event.total ?? '-'}`
        : ''
    log(
      `[EVENT] ${event.type} | nick="${event.user?.nickname ?? ''}" | content="${
        event.content ?? ''
      }"${extra}`
    )
  })

  ipcMain.on(IPC.captureRawNode, (_e, html: string) => {
    broadcast(IPC.rawNode, html)
    log(`[RAW] ${html}`)
  })

  ipcMain.handle(IPC.getLogPath, () => getLogPath())
  ipcMain.handle(IPC.openLogDir, () => shell.openPath(getLogDir()))

  ipcMain.on(IPC.captureStatus, (_e, state: Partial<CaptureState>) => {
    setCaptureState(state)
  })
}

// ----------------------- 生命周期 -----------------------

app.whenReady().then(() => {
  initLogger()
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
