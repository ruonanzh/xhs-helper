import { ReactNode, useEffect, useState } from 'react'
import { AppSettings, CaptureState, SelectorConfig } from '@shared/types'
import { useLiveStore } from '../store'

function Section({ title, children }: { title: string; children: ReactNode }): JSX.Element {
  return (
    <section className="card">
      <h3>{title}</h3>
      {children}
    </section>
  )
}

export function Control(): JSX.Element {
  const [settings, setLocal] = useState<AppSettings | null>(null)
  const [capture, setCap] = useState<CaptureState>({ status: 'idle', url: '' })
  const [urlInput, setUrlInput] = useState('')
  const [logPath, setLogPath] = useState('')
  const rawNodes = useLiveStore((s) => s.rawNodes)
  const pushRaw = useLiveStore((s) => s.pushRaw)
  const events = useLiveStore((s) => s.events)
  const pushEvent = useLiveStore((s) => s.pushEvent)

  useEffect(() => {
    window.api.getSettings().then((s) => {
      setLocal(s)
      setUrlInput(s.url)
    })
    window.api.getLogPath().then(setLogPath)
    const offStatus = window.api.onCaptureStatus(setCap)
    const offRaw = window.api.onRawNode(pushRaw)
    const offEvent = window.api.onLiveEvent(pushEvent)
    return () => {
      offStatus()
      offRaw()
      offEvent()
    }
  }, [pushRaw, pushEvent])

  if (!settings) return <div className="loading">加载中…</div>

  const patch = async (partial: Partial<AppSettings>): Promise<void> => {
    const next = await window.api.setSettings(partial)
    setLocal(next)
  }

  const patchOverlay = (o: Partial<AppSettings['overlay']>): Promise<void> =>
    patch({ overlay: { ...settings.overlay, ...o } })

  const patchShow = (key: keyof AppSettings['overlay']['show'], val: boolean): Promise<void> =>
    patchOverlay({ show: { ...settings.overlay.show, [key]: val } })

  const patchSelectors = (sel: Partial<SelectorConfig>): void => {
    setLocal({ ...settings, selectors: { ...settings.selectors, ...sel } })
  }

  const saveSelectors = async (): Promise<void> => {
    const next = await window.api.setSelectors(settings.selectors)
    setLocal(next)
  }

  const recentCounts = events.reduce<Record<string, number>>((acc, e) => {
    acc[e.type] = (acc[e.type] ?? 0) + 1
    return acc
  }, {})

  return (
    <div className="control">
      <header>
        <h2>小红书直播助手</h2>
        <span className={`status ${capture.status}`}>
          {capture.status === 'ready'
            ? '已连接'
            : capture.status === 'loading'
              ? '加载中'
              : capture.status === 'error'
                ? '错误'
                : '未开始'}
        </span>
      </header>

      <Section title="直播间">
        <label className="field">
          <span>直播间链接</span>
          <input
            type="text"
            placeholder="https://www.xiaohongshu.com/livestream/..."
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
          />
        </label>
        <div className="btn-row">
          <button className="primary" onClick={() => window.api.loadUrl(urlInput.trim())}>
            加载并抓取
          </button>
          <button onClick={() => window.api.reload()}>回到直播间（重载）</button>
        </div>
        <div className="btn-row">
          <button onClick={() => window.api.showCapture()}>显示抓取窗（扫码登录）</button>
          <button onClick={() => window.api.hideCapture()}>隐藏抓取窗</button>
          <button className="danger" onClick={() => window.api.stopCapture()}>
            停止抓取
          </button>
        </div>
        {capture.url ? <p className="hint">当前抓取页：{capture.url}</p> : null}
        {capture.message ? <p className="err-msg">错误：{capture.message}</p> : null}
        <p className="hint">
          收到事件：弹幕 {recentCounts.danmaku ?? 0}，进场 {recentCounts.enter ?? 0}，关注{' '}
          {recentCounts.follow ?? 0}，点赞 {recentCounts.like ?? 0}，礼物 {recentCounts.gift ?? 0}
        </p>
      </Section>

      <Section title="悬浮窗">
        <label className="field">
          <span>不透明度 {Math.round(settings.overlay.opacity * 100)}%</span>
          <input
            type="range"
            min={0.2}
            max={1}
            step={0.05}
            value={settings.overlay.opacity}
            onChange={(e) => patchOverlay({ opacity: Number(e.target.value) })}
          />
        </label>
        <label className="field">
          <span>字号 {settings.overlay.fontSize}px</span>
          <input
            type="range"
            min={11}
            max={28}
            step={1}
            value={settings.overlay.fontSize}
            onChange={(e) => patchOverlay({ fontSize: Number(e.target.value) })}
          />
        </label>
        <label className="field">
          <span>最大显示条数 {settings.overlay.maxItems}</span>
          <input
            type="range"
            min={50}
            max={500}
            step={10}
            value={settings.overlay.maxItems}
            onChange={(e) => patchOverlay({ maxItems: Number(e.target.value) })}
          />
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={settings.overlay.alwaysOnTop}
            onChange={(e) => patchOverlay({ alwaysOnTop: e.target.checked })}
          />
          窗口置顶（始终显示在其他窗口之上）
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={settings.overlay.clickThrough}
            onChange={(e) => {
              patchOverlay({ clickThrough: e.target.checked })
              window.api.setIgnoreMouse(e.target.checked)
            }}
          />
          鼠标穿透（点击穿过悬浮窗，关闭后可拖动）
        </label>
        <button onClick={() => window.api.resetOverlayPosition()}>重置悬浮窗位置</button>
      </Section>

      <Section title="显示项">
        <div className="toggles">
          {(['danmaku', 'enter', 'follow', 'like', 'gift'] as const).map((k) => (
            <label key={k} className="check">
              <input
                type="checkbox"
                checked={settings.overlay.show[k]}
                onChange={(e) => patchShow(k, e.target.checked)}
              />
              {{ danmaku: '弹幕', enter: '进场', follow: '关注', like: '点赞', gift: '礼物' }[k]}
            </label>
          ))}
        </div>
      </Section>

      <Section title="过滤">
        <label className="field">
          <span>关键词过滤（逗号分隔，仅显示包含关键词的弹幕，留空不过滤）</span>
          <input
            type="text"
            value={settings.filters.keywords.join(',')}
            onChange={(e) =>
              patch({
                filters: {
                  ...settings.filters,
                  keywords: e.target.value
                    .split(/[,，]/)
                    .map((s) => s.trim())
                    .filter(Boolean)
                }
              })
            }
          />
        </label>
      </Section>

      <Section title="选择器配置（高级 / 适配小红书改版）">
        <p className="hint">
          若抓不到数据，请勾选“调试模式”，下方会显示新增节点的 HTML，据此填写选择器后点击“保存并重载”。
        </p>
        {(
          [
            ['root', '根容器'],
            ['item', '单条消息'],
            ['nickname', '昵称'],
            ['content', '内容'],
            ['avatar', '头像'],
            ['onlineSelector', '在线人数'],
            ['likeSelector', '累计点赞']
          ] as const
        ).map(([key, label]) => (
          <label className="field" key={key}>
            <span>{label}（CSS 选择器）</span>
            <input
              type="text"
              value={(settings.selectors as any)[key]}
              onChange={(e) => patchSelectors({ [key]: e.target.value } as Partial<SelectorConfig>)}
            />
          </label>
        ))}
        <label className="check">
          <input
            type="checkbox"
            checked={settings.selectors.debug}
            onChange={(e) => patchSelectors({ debug: e.target.checked })}
          />
          调试模式（上报原始节点 HTML）
        </label>
        <button className="primary" onClick={saveSelectors}>
          保存并重载抓取窗
        </button>

        <div className="btn-row">
          <button onClick={() => window.api.openLogDir()}>打开日志文件夹</button>
        </div>
        {logPath ? <p className="hint">日志文件：{logPath}</p> : null}

        {settings.selectors.debug && (
          <div className="raw-list">
            <h4>新增节点（最近 {rawNodes.length}）</h4>
            {rawNodes
              .slice()
              .reverse()
              .map((html, i) => (
                <pre key={i} className="raw-item">
                  {html}
                </pre>
              ))}
          </div>
        )}
      </Section>

      <footer>
        <div className="btn-row">
          <button
            className="danger block"
            onClick={() => {
              if (window.confirm('确定要退出应用吗？将关闭悬浮窗、抓取窗与整个程序。')) {
                window.api.quitApp()
              }
            }}
          >
            退出应用
          </button>
        </div>
        <p className="disclaimer">
          仅用于自己直播间的弹幕互动展示，请遵守平台服务条款，勿抓取/存储他人隐私数据。
        </p>
      </footer>
    </div>
  )
}
