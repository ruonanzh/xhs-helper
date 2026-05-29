// 注入到小红书直播间页面的 preload。
// 通过 MutationObserver 观察已渲染的弹幕/事件节点并经 IPC 上报。
import { ipcRenderer } from 'electron'
import { DEFAULT_SELECTORS, IPC, LiveEvent, LiveEventType, SelectorConfig } from '@shared/types'
import { classify, normalizeText, parseCount, splitNickContent } from '@shared/extract'

let cfg: SelectorConfig = DEFAULT_SELECTORS
let observer: MutationObserver | null = null
let onlineTimer: ReturnType<typeof setInterval> | null = null

// 去重：最近出现过的文本，避免同一节点重复上报
const recent = new Map<string, number>()
const DEDUP_WINDOW_MS = 4000

let seq = 0
function makeId(): string {
  seq = (seq + 1) % 1_000_000
  return `${Date.now()}-${seq}`
}

function isDuplicate(key: string): boolean {
  const now = Date.now()
  // 清理过期项
  for (const [k, t] of recent) {
    if (now - t > DEDUP_WINDOW_MS) recent.delete(k)
  }
  if (recent.has(key)) return true
  recent.set(key, now)
  return false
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

  // 去重键：节点文本 + 类型粗判
  if (isDuplicate(fullText)) return null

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

  // 调试模式：上报原始 HTML，便于用户配置选择器
  if (cfg.debug) {
    const html = (el.outerHTML || '').slice(0, 600)
    if (html) ipcRenderer.send(IPC.captureRawNode, html)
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

function startOnlinePoll(): void {
  if (onlineTimer) clearInterval(onlineTimer)
  if (!cfg.onlineSelector) return
  onlineTimer = setInterval(() => {
    const el = document.querySelector(cfg.onlineSelector)
    if (!el) return
    const text = normalizeText((el as HTMLElement).innerText || el.textContent)
    const n = parseCount(text)
    if (n !== undefined) {
      emit({ id: makeId(), type: 'stats', ts: Date.now(), online: n, content: text })
    }
  }, 3000)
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
    startOnlinePoll()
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
