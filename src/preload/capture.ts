// 注入到小红书直播间页面的 preload。
// 通过 MutationObserver 观察已渲染的弹幕/事件节点并经 IPC 上报。
import { ipcRenderer } from 'electron'
import { DEFAULT_SELECTORS, IPC, LiveEvent, LiveEventType, SelectorConfig } from '@shared/types'
import {
  classify,
  isUiNoise,
  normalizeText,
  parseCount,
  parseLikeTotal,
  splitNickContent
} from '@shared/extract'

let cfg: SelectorConfig = DEFAULT_SELECTORS
let observer: MutationObserver | null = null
let onlineTimer: ReturnType<typeof setInterval> | null = null

// 去重：优先用每条消息的唯一 custom-key（小红书虚拟列表会重渲染老节点，
// 仅靠文本会让老弹幕反复出现）；没有 custom-key 时退回到文本+短窗口去重。
const recent = new Map<string, number>()
const TEXT_WINDOW_MS = 4000
const KEY_WINDOW_MS = 10 * 60 * 1000
const MAX_WINDOW_MS = KEY_WINDOW_MS

let seq = 0
function makeId(): string {
  seq = (seq + 1) % 1_000_000
  return `${Date.now()}-${seq}`
}

function dedupInfo(el: Element, fullText: string): { key: string; windowMs: number } {
  const host = el.closest?.('[custom-key]')
  const ck = host?.getAttribute('custom-key')
  if (ck) return { key: `k:${ck}`, windowMs: KEY_WINDOW_MS }
  return { key: `t:${fullText}`, windowMs: TEXT_WINDOW_MS }
}

function isDuplicate(key: string, windowMs: number): boolean {
  const now = Date.now()
  // 清理过期项（按最大窗口）
  for (const [k, t] of recent) {
    if (now - t > MAX_WINDOW_MS) recent.delete(k)
  }
  const last = recent.get(key)
  recent.set(key, now)
  return last !== undefined && now - last < windowMs
}

function emit(event: LiveEvent): void {
  ipcRenderer.send(IPC.captureEvent, event)
}

function pickAvatar(el: Element): string | undefined {
  let img: Element | null = null
  if (cfg.avatar) img = el.querySelector(cfg.avatar)
  if (!img) img = el.querySelector('img')
  const src = img?.getAttribute('src') || img?.getAttribute('data-src') || undefined
  return src || undefined
}

function buildEvent(el: Element): LiveEvent | null {
  const fullText = normalizeText((el as HTMLElement).innerText || el.textContent)
  if (!fullText) return null

  // 启发式模式（未配置 item 选择器）下过滤播放器控件/系统文案；
  // 一旦用户配置了 item 选择器即完全信任，不再降噪。
  if (!cfg.item && isUiNoise(fullText)) return null

  // 去重（优先 custom-key，退回文本）
  const dk = dedupInfo(el, fullText)
  if (isDuplicate(dk.key, dk.windowMs)) return null

  const type: LiveEventType = classify(fullText, cfg)
  const avatar = pickAvatar(el)

  let nickname: string | undefined
  let content = fullText

  // 优先使用配置选择器
  if (cfg.nickname) {
    const n = el.querySelector(cfg.nickname)
    if (n) nickname = normalizeText((n as HTMLElement).innerText || n.textContent)
  }
  if (cfg.content) {
    const c = el.querySelector(cfg.content)
    if (c) content = normalizeText((c as HTMLElement).innerText || c.textContent)
  }

  // 未配置时的启发式拆分
  if (!cfg.nickname && type === 'danmaku') {
    const split = splitNickContent(fullText)
    nickname = split.nickname
    content = split.content
  }

  const event: LiveEvent = {
    id: makeId(),
    type,
    ts: Date.now(),
    user: nickname || avatar ? { nickname: nickname || '', avatar } : undefined,
    raw: cfg.debug ? fullText : undefined
  }

  if (type === 'danmaku') {
    event.content = content
  } else if (type === 'like') {
    event.likeCount = parseCount(fullText)
    event.content = fullText
  } else if (type === 'gift') {
    event.content = fullText
    event.giftCount = parseCount(fullText)
  } else {
    event.content = fullText
  }

  return event
}

function handleAddedNode(node: Node): void {
  if (node.nodeType !== Node.ELEMENT_NODE) return
  const el = node as Element

  // 调试模式：上报节点摘要(标签/类名/文本/HTML)，便于用户确定选择器
  if (cfg.debug) {
    const tag = el.tagName ? el.tagName.toLowerCase() : '?'
    const cls = (el.getAttribute && el.getAttribute('class')) || ''
    const text = normalizeText((el as HTMLElement).innerText || el.textContent).slice(0, 80)
    const html = (el.outerHTML || '').slice(0, 400)
    if (text || html) {
      ipcRenderer.send(
        IPC.captureRawNode,
        `<${tag}${cls ? ` class="${cls}"` : ''}> text="${text}" | ${html}`
      )
    }
  }

  // 有配置 item 选择器时，仅处理匹配项
  if (cfg.item) {
    const items: Element[] = []
    if (el.matches?.(cfg.item)) items.push(el)
    el.querySelectorAll?.(cfg.item).forEach((n) => items.push(n))
    for (const it of items) {
      const ev = buildEvent(it)
      if (ev) emit(ev)
    }
    return
  }

  // 无配置：启发式，处理“叶子文本节点”
  const text = normalizeText((el as HTMLElement).innerText || el.textContent)
  if (!text || text.length > 120) return
  // 跳过包含太多子元素的容器（更可能是布局节点）
  if (el.querySelectorAll('*').length > 12) return
  const ev = buildEvent(el)
  if (ev) emit(ev)
}

function startObserver(): void {
  const root = (cfg.root && document.querySelector(cfg.root)) || document.body
  if (!root) return
  observer?.disconnect()
  observer = new MutationObserver((mutations) => {
    for (const m of mutations) {
      m.addedNodes.forEach(handleAddedNode)
    }
  })
  observer.observe(root, { childList: true, subtree: true })
}

function readText(selector: string): string {
  if (!selector) return ''
  const el = document.querySelector(selector)
  if (!el) return ''
  return normalizeText((el as HTMLElement).innerText || el.textContent)
}

let lastOnline: number | undefined
let lastTotal: number | undefined

// 轮询在线人数与累计点赞数，变化时上报 stats 事件
function startStatsPoll(): void {
  if (onlineTimer) clearInterval(onlineTimer)
  if (!cfg.onlineSelector && !cfg.likeSelector) return
  const tick = (): void => {
    const online = cfg.onlineSelector ? parseCount(readText(cfg.onlineSelector)) : undefined
    const total = cfg.likeSelector ? parseLikeTotal(readText(cfg.likeSelector)) : undefined
    if (online === undefined && total === undefined) return
    if (online === lastOnline && total === lastTotal) return
    lastOnline = online
    lastTotal = total
    emit({ id: makeId(), type: 'stats', ts: Date.now(), online, total })
  }
  tick()
  onlineTimer = setInterval(tick, 3000)
}

async function init(): Promise<void> {
  try {
    const remote = (await ipcRenderer.invoke(IPC.captureGetSelectors)) as SelectorConfig
    if (remote) cfg = remote
  } catch {
    // 使用默认
  }
  const boot = (): void => {
    startObserver()
    startStatsPoll()
  }
  if (document.readyState === 'complete' || document.readyState === 'interactive') {
    boot()
  } else {
    window.addEventListener('DOMContentLoaded', boot)
  }
  // 页面是 SPA，路由变化后重新挂载观察器
  window.addEventListener('load', () => setTimeout(boot, 1500))
}

init()
