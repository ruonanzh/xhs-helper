// 跨进程共享的类型与常量（main / preload / renderer 共用）

export type LiveEventType =
  | 'danmaku' // 弹幕
  | 'enter' // 进入直播间
  | 'follow' // 关注
  | 'like' // 点赞
  | 'gift' // 礼物
  | 'stats' // 在线/累计人数
  | 'system' // 系统/状态

export interface LiveUser {
  nickname: string
  avatar?: string
  userId?: string
  fansClubLevel?: number
}

export interface LiveEvent {
  id: string
  type: LiveEventType
  ts: number
  user?: LiveUser
  content?: string
  giftName?: string
  giftCount?: number
  likeCount?: number
  online?: number
  total?: number
  /** 调试用：原始文本/HTML 片段 */
  raw?: string
}

export type CaptureStatus = 'idle' | 'loading' | 'ready' | 'error'

export interface CaptureState {
  status: CaptureStatus
  url: string
  message?: string
}

/** DOM 抓取的选择器配置（可在设置中调整以适配小红书改版） */
export interface SelectorConfig {
  /** 需要观察的根容器，默认 body */
  root: string
  /** 单条消息节点的选择器；为空时启用启发式抓取 */
  item: string
  /** 昵称选择器（item 内） */
  nickname: string
  /** 内容选择器（item 内） */
  content: string
  /** 头像选择器（item 内） */
  avatar: string
  /** 在线人数文本所在选择器（轮询读取） */
  onlineSelector: string
  /** 累计点赞数文本所在选择器（轮询读取，如“2.5万赞”） */
  likeSelector: string
  /** 关键词分类 */
  enterKeywords: string[]
  followKeywords: string[]
  likeKeywords: string[]
  giftKeywords: string[]
  /** 调试模式：上报新增节点原始 HTML，便于配置选择器 */
  debug: boolean
}

export interface DisplayToggles {
  danmaku: boolean
  enter: boolean
  follow: boolean
  like: boolean
  gift: boolean
}

export interface OverlaySettings {
  x?: number
  y?: number
  width: number
  height: number
  opacity: number
  fontSize: number
  maxItems: number
  clickThrough: boolean
  alwaysOnTop: boolean
  show: DisplayToggles
}

export interface FilterSettings {
  keywords: string[]
  minFansLevel: number
}

export interface AppSettings {
  url: string
  selectors: SelectorConfig
  overlay: OverlaySettings
  filters: FilterSettings
}

// 默认选择器已按小红书直播页当前 DOM 结构预填：
//   弹幕/点赞/关注/(自己)进场：.virtual-list-item > .msg-item > .msg-content
//       昵称 span.nickname，内容 span.content（系统消息内容 span 无 class）
//   折叠的“XX 来了”进场：.folded-interaction-content
//       昵称 .folded-interaction-nickname，文本 .folded-interaction-text
// 若小红书改版导致抓取失效，可在“选择器配置”里开启调试模式查看新结构后调整。
export const DEFAULT_SELECTORS: SelectorConfig = {
  root: 'body',
  item: '.msg-item, .folded-interaction-content',
  nickname: '.nickname, .folded-interaction-nickname',
  content: '.content, .folded-interaction-text',
  avatar: 'img',
  onlineSelector: '.online-count .count-number',
  likeSelector: '.anchor-wrapper',
  enterKeywords: ['来了', '来啦', '进入直播间', '进了直播间'],
  followKeywords: ['关注了主播', '关注了', '关注主播'],
  likeKeywords: ['点赞', '赞了', '点了', '个赞', '为主播点赞'],
  giftKeywords: ['送出', '送给', '赠送', '送了'],
  debug: false
}

export const DEFAULT_SETTINGS: AppSettings = {
  url: '',
  selectors: DEFAULT_SELECTORS,
  overlay: {
    width: 360,
    height: 520,
    opacity: 0.9,
    fontSize: 14,
    maxItems: 200,
    clickThrough: false,
    alwaysOnTop: true,
    show: { danmaku: true, enter: true, follow: true, like: true, gift: true }
  },
  filters: { keywords: [], minFansLevel: 0 }
}

/** IPC 通道名常量 */
export const IPC = {
  // capture preload -> main
  captureEvent: 'capture:event',
  captureRawNode: 'capture:raw-node',
  captureGetSelectors: 'capture:get-selectors',
  // control/overlay -> main
  loadUrl: 'capture:load-url',
  reload: 'capture:reload',
  stopCapture: 'capture:stop',
  showCapture: 'capture:show',
  hideCapture: 'capture:hide',
  quitApp: 'app:quit',
  getSettings: 'settings:get',
  setSettings: 'settings:set',
  setSelectors: 'capture:set-selectors',
  overlaySetIgnoreMouse: 'overlay:set-ignore-mouse',
  overlayResetPosition: 'overlay:reset-position',
  // 日志
  getLogPath: 'log:get-path',
  openLogDir: 'log:open-dir',
  // main -> renderers (broadcast)
  liveEvent: 'live:event',
  captureStatus: 'capture:status',
  rawNode: 'capture:raw-node-broadcast'
} as const
