import { app } from 'electron'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { AppSettings, DEFAULT_SELECTORS, DEFAULT_SETTINGS } from '@shared/types'

// 极简 JSON 设置持久化，避免引入 ESM/CJS 不兼容的第三方依赖。
class SettingsStore {
  private file: string
  private data: AppSettings

  constructor() {
    const dir = app.getPath('userData')
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    this.file = join(dir, 'settings.json')
    this.data = this.load()
  }

  private load(): AppSettings {
    try {
      if (existsSync(this.file)) {
        const parsed = JSON.parse(readFileSync(this.file, 'utf-8'))
        const merged = this.merge(DEFAULT_SETTINGS, parsed)
        // 迁移：旧版本选择器为空（启发式抓取，易抓到 UI 文案），
        // 升级为已知的小红书选择器；仅保留用户的调试开关与在线人数选择器。
        const sel = merged.selectors
        if (!sel.item && !sel.nickname && !sel.content) {
          merged.selectors = {
            ...DEFAULT_SELECTORS,
            debug: sel.debug,
            onlineSelector: sel.onlineSelector || DEFAULT_SELECTORS.onlineSelector
          }
        }
        return merged
      }
    } catch (e) {
      console.error('[settings] load failed:', e)
    }
    return structuredClone(DEFAULT_SETTINGS)
  }

  // 深合并，保证新增默认字段不会因旧配置缺失而丢失
  private merge<T>(base: T, override: Partial<T>): T {
    const out: any = Array.isArray(base) ? [...(base as any)] : { ...base }
    for (const key of Object.keys(override ?? {})) {
      const o = (override as any)[key]
      const b = (base as any)[key]
      if (o && typeof o === 'object' && !Array.isArray(o) && b && typeof b === 'object') {
        out[key] = this.merge(b, o)
      } else if (o !== undefined) {
        out[key] = o
      }
    }
    return out
  }

  get(): AppSettings {
    return this.data
  }

  set(partial: Partial<AppSettings>): AppSettings {
    this.data = this.merge(this.data, partial)
    this.persist()
    return this.data
  }

  private persist(): void {
    try {
      writeFileSync(this.file, JSON.stringify(this.data, null, 2), 'utf-8')
    } catch (e) {
      console.error('[settings] persist failed:', e)
    }
  }
}

export const settingsStore = new SettingsStore()
