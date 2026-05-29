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

/** 从“xxx 为主播点了5个赞”之类文本中提取数字 */
export function parseCount(text: string): number | undefined {
  const m = text.match(/(\d+)/)
  return m ? Number(m[1]) : undefined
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
