// 纯函数：分类与文本清洗。可在 preload（页面上下文）中复用。
import type { LiveEventType, SelectorConfig } from './types'

export function normalizeText(s: string | null | undefined): string {
  if (!s) return ''
  return s.replace(/\s+/g, ' ').trim()
}

/** 根据文本关键词判断消息类型 */
export function classify(text: string, cfg: SelectorConfig): LiveEventType {
  if (cfg.giftKeywords.some((k) => k && text.includes(k))) return 'gift'
  if (cfg.followKeywords.some((k) => k && text.includes(k))) return 'follow'
  if (cfg.enterKeywords.some((k) => k && text.includes(k))) return 'enter'
  if (cfg.likeKeywords.some((k) => k && text.includes(k))) return 'like'
  return 'danmaku'
}

/** 把带单位的数字（如“2.5万”“1.2k”“104”）换算为整数 */
function toNumber(numStr: string, unit?: string): number | undefined {
  const n = parseFloat(numStr)
  if (Number.isNaN(n)) return undefined
  const u = (unit || '').toLowerCase()
  if (u === '亿') return Math.round(n * 1e8)
  if (u === '万' || u === 'w') return Math.round(n * 1e4)
  if (u === '千' || u === 'k') return Math.round(n * 1e3)
  return Math.round(n)
}

/** 从文本中提取第一个数字（支持 万/千/w/k 单位、小数、前导符号如“·104”） */
export function parseCount(text: string): number | undefined {
  const m = text.match(/([\d.]+)\s*(亿|万|千|w|k)?/i)
  if (!m) return undefined
  return toNumber(m[1], m[2])
}

/** 专门提取“X赞”里的点赞总数（锚定“赞”字，避免误取昵称中的数字） */
export function parseLikeTotal(text: string): number | undefined {
  const m = text.match(/([\d.]+)\s*(亿|万|千|w|k)?\s*赞/i)
  if (!m) return undefined
  return toNumber(m[1], m[2])
}

// 直播页里常见的播放器控件 / 系统文案，启发式模式下不应作为弹幕展示
const UI_NOISE_EXACT = new Set([
  '全屏观看',
  '全屏',
  '分享',
  '关闭弹幕',
  '开启弹幕',
  '弹幕',
  '弹',
  '回直播',
  '回到顶部',
  '关注',
  '已关注',
  '蓝光',
  '超清',
  '高清',
  '标清',
  '原画',
  '蓝光 超清 超清',
  '直播加载中',
  '登录成功',
  '我知道了',
  '说点什么...',
  '说点什么',
  '发送',
  '表情',
  '设置',
  '更多'
])

const UI_NOISE_INCLUDES = [
  '您的浏览器似乎开启了广告屏蔽',
  '温馨提示',
  '加入插件白名单',
  '请移除插件',
  '我要申诉',
  '直播已结束',
  '通知欢迎来到直播间',
  '第一次直播点个赞'
]

/** 判断是否为直播页 UI/系统文案（用于启发式抓取的降噪） */
export function isUiNoise(text: string): boolean {
  if (!text) return true
  if (UI_NOISE_EXACT.has(text)) return true
  return UI_NOISE_INCLUDES.some((k) => text.includes(k))
}

/** 尝试把“昵称：内容”或“昵称 内容”拆分 */
export function splitNickContent(text: string): { nickname?: string; content: string } {
  const colon = text.indexOf('：')
  if (colon > 0 && colon < 24) {
    return { nickname: text.slice(0, colon).trim(), content: text.slice(colon + 1).trim() }
  }
  const colon2 = text.indexOf(':')
  if (colon2 > 0 && colon2 < 24) {
    return { nickname: text.slice(0, colon2).trim(), content: text.slice(colon2 + 1).trim() }
  }
  return { content: text }
}
