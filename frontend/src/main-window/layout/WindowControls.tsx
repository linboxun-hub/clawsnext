import { useCallback, useEffect, useState } from 'react'
import { getCurrentWindow, type Window as TauriWindow } from '@tauri-apps/api/window'
import { IconButton } from '../../ui/Button'
import { IconMinus, IconSquare, IconX } from '../../ui/Icons'
import { useLanguage } from '../../locales'

/**
 * 窗口控制按钮组（最小化 / 最大化 / 关闭）。
 *
 * 2026-11-18 换壳：这三枚按钮原先住在独立的一条 40px 标题栏里（和主区 header
 * 上下叠成两条带）。方案 B 把它们**并进主区顶栏右端**，与 ⋯ / ⤢ 同一排，
 * 顶部从此只剩一条。
 *
 * 从 TitleBar 拆出来的原因：TitleBar 渲染在 App 层，而主区顶栏（ChatPanel 的
 * .chat-header）渲染在更下层 —— 兄弟节点无法直接传 props，拆成独立组件后
 * 两边都能各自持有它。
 */
export function WindowControls() {
  const { t } = useLanguage()
  const [win, setWin] = useState<TauriWindow | null>(null)

  useEffect(() => {
    let cancelled = false
    if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return
    try {
      const w = getCurrentWindow()
      if (!cancelled) setWin(w)
    } catch {
      /* 非 Tauri 环境（浏览器预览）没有窗口控制 */
    }
    return () => {
      cancelled = true
    }
  }, [])

  const minimize = useCallback(() => void win?.minimize(), [win])
  const toggleMaximize = useCallback(async () => {
    if (!win) return
    const isMax = await win.isMaximized()
    if (isMax) await win.unmaximize()
    else await win.maximize()
  }, [win])
  const closeWindow = useCallback(() => void win?.close(), [win])

  return (
    <div className="title-bar-right title-bar-desktop-controls">
      <IconButton variant="win-btn" label={t('titleBar.minimize')} onClick={minimize}>
        <IconMinus size={14} strokeWidth={1.5} />
      </IconButton>
      <IconButton
        variant="win-btn"
        label={t('titleBar.maximize')}
        onClick={() => void toggleMaximize()}
      >
        <IconSquare size={14} strokeWidth={1.5} />
      </IconButton>
      <IconButton variant="win-close" label={t('titleBar.close')} onClick={closeWindow}>
        <IconX size={14} strokeWidth={1.5} />
      </IconButton>
    </div>
  )
}
