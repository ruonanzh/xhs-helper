import { create } from 'zustand'
import { AppSettings, CaptureState, DEFAULT_SETTINGS, LiveEvent } from '@shared/types'

interface LiveStore {
  events: LiveEvent[]
  settings: AppSettings
  capture: CaptureState
  rawNodes: string[]
  pushEvent: (e: LiveEvent) => void
  setSettings: (s: AppSettings) => void
  setCapture: (c: CaptureState) => void
  pushRaw: (html: string) => void
  clear: () => void
}

// 环形缓冲：超过上限时丢弃最旧的，防止内存膨胀
function ring<T>(arr: T[], item: T, max: number): T[] {
  const next = arr.length >= max ? arr.slice(arr.length - max + 1) : arr.slice()
  next.push(item)
  return next
}

export const useLiveStore = create<LiveStore>((set, get) => ({
  events: [],
  settings: DEFAULT_SETTINGS,
  capture: { status: 'idle', url: '' },
  rawNodes: [],
  pushEvent: (e) =>
    set((state) => ({ events: ring(state.events, e, Math.max(50, state.settings.overlay.maxItems)) })),
  setSettings: (s) => set({ settings: s }),
  setCapture: (c) => set({ capture: c }),
  pushRaw: (html) => set((state) => ({ rawNodes: ring(state.rawNodes, html, 40) })),
  clear: () => set({ events: [] })
}))

export function passesFilters(e: LiveEvent, settings: AppSettings): boolean {
  const show = settings.overlay.show
  if (e.type === 'danmaku' && !show.danmaku) return false
  if (e.type === 'enter' && !show.enter) return false
  if (e.type === 'follow' && !show.follow) return false
  if (e.type === 'like' && !show.like) return false
  if (e.type === 'gift' && !show.gift) return false

  const { keywords, minFansLevel } = settings.filters
  if (e.type === 'danmaku' && keywords.length > 0) {
    const text = `${e.user?.nickname ?? ''} ${e.content ?? ''}`
    if (!keywords.some((k) => k && text.includes(k))) return false
  }
  if (minFansLevel > 0 && (e.user?.fansClubLevel ?? 0) < minFansLevel) {
    // 仅对弹幕应用粉丝等级过滤
    if (e.type === 'danmaku') return false
  }
  return true
}
