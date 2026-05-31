import { useEffect, useMemo, useRef, useState } from 'react'
import { LiveEvent } from '@shared/types'
import { passesFilters, useLiveStore } from '../store'

const TYPE_META: Record<string, { icon: string; cls: string; label: string }> = {
  danmaku: { icon: '💬', cls: 'ev-danmaku', label: '' },
  enter: { icon: '🚪', cls: 'ev-enter', label: '进入' },
  follow: { icon: '⭐', cls: 'ev-follow', label: '关注' },
  like: { icon: '👍', cls: 'ev-like', label: '点赞' },
  gift: { icon: '🎁', cls: 'ev-gift', label: '礼物' },
  stats: { icon: '', cls: 'ev-stats', label: '' },
  system: { icon: 'ℹ️', cls: 'ev-system', label: '' }
}

function formatCount(n: number): string {
  if (n >= 1e8) return `${(n / 1e8).toFixed(1).replace(/\.0$/, '')}亿`
  if (n >= 1e4) return `${(n / 1e4).toFixed(1).replace(/\.0$/, '')}万`
  return `${n}`
}

function Row({ e, fontSize }: { e: LiveEvent; fontSize: number }): JSX.Element {
  const meta = TYPE_META[e.type] ?? TYPE_META.system
  return (
    <div className={`row ${meta.cls}`} style={{ fontSize }}>
      {e.user?.avatar ? (
        <img className="avatar" src={e.user.avatar} alt="" referrerPolicy="no-referrer" />
      ) : (
        <span className="avatar-placeholder">{meta.icon}</span>
      )}
      <span className="body">
        {e.user?.nickname ? <span className="nick">{e.user.nickname}</span> : null}
        {meta.label ? <span className="tag">{meta.label}</span> : null}
        {e.content ? <span className="content">{e.content}</span> : null}
      </span>
    </div>
  )
}

export function Overlay(): JSX.Element {
  const events = useLiveStore((s) => s.events)
  const settings = useLiveStore((s) => s.settings)
  const setSettings = useLiveStore((s) => s.setSettings)
  const setCapture = useLiveStore((s) => s.setCapture)
  const pushEvent = useLiveStore((s) => s.pushEvent)
  const capture = useLiveStore((s) => s.capture)

  const [online, setOnline] = useState<number | undefined>(undefined)
  const [totalLikes, setTotalLikes] = useState<number | undefined>(undefined)
  const listRef = useRef<HTMLDivElement>(null)
  const stickToBottom = useRef(true)

  useEffect(() => {
    window.api.getSettings().then(setSettings)
    const offEvent = window.api.onLiveEvent((e) => {
      if (e.type === 'stats') {
        if (typeof e.online === 'number') setOnline(e.online)
        if (typeof e.total === 'number') setTotalLikes(e.total)
        return
      }
      pushEvent(e)
    })
    const offSettings = window.api.onSettings(setSettings)
    const offStatus = window.api.onCaptureStatus(setCapture)
    return () => {
      offEvent()
      offSettings()
      offStatus()
    }
  }, [pushEvent, setSettings, setCapture])

  const visible = useMemo(
    () => events.filter((e) => passesFilters(e, settings)),
    [events, settings]
  )

  useEffect(() => {
    if (stickToBottom.current && listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight
    }
  }, [visible])

  const onScroll = (): void => {
    const el = listRef.current
    if (!el) return
    stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40
  }

  return (
    <div className="overlay-root" style={{ opacity: settings.overlay.opacity }}>
      <div className="titlebar">
        <span className="drag-region">⠿ 拖动</span>
        <span className="stats">
          {online !== undefined ? (
            <span className="stat online" title="在线人数">
              👁 {formatCount(online)}
            </span>
          ) : null}
          {totalLikes !== undefined ? (
            <span className="stat likes" title="累计点赞">
              👍 {formatCount(totalLikes)}
            </span>
          ) : null}
        </span>
        <span className={`dot ${capture.status}`} title={capture.status} />
      </div>
      <div className="list" ref={listRef} onScroll={onScroll}>
        {visible.length === 0 ? (
          <div className="empty">等待弹幕…（在控制窗设置直播间链接）</div>
        ) : (
          visible.map((e) => <Row key={e.id} e={e} fontSize={settings.overlay.fontSize} />)
        )}
      </div>
    </div>
  )
}
