/**
 * RightRail — 右侧 Tab 面板（挤压布局，不覆盖消息区）。
 *
 * 视觉基线：as-harness `features/review/review-sidebar.tsx`。
 * 两态：
 *   ① open   → <aside class="rail-panel">：左缘拖拽手柄 + 40px Tab 栏 + 面板体
 *   ② closed → 28px 竖排恢复条（.rail-restore，文案 rail.showPanel）
 *
 * 状态归属：activeId / open / fullscreen / width 的唯一权威在**本组件**。
 * localStorage（clawsnext_right_panel_state）只是持久化，命令式通道
 * （openRailPanel 等）是单向请求 —— 不另存一份，避免双源不同步。
 * 旧 key nuphus_right_panel_state / nuphus_rail_state 按需求直接忽略，不做迁移。
 *
 * 扩展方式见 shell/railRegistry.ts 顶部注释。
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import type { TimelineEntry } from '../../core/types'
import { useLanguage } from '../../locales'
import { IconPanelToggle } from '../../ui/Icons'
import {
  hasRailPanel,
  setRailPanelOpen,
  subscribeRailPanelRequest,
  useRailPanels,
  type RailPanelDef,
  type RailPanelRequest,
} from './railRegistry'
import { registerAllRailPanels, registerDataRailPanels, type RailTokenUsage } from './panels'
import { RailIconMaximize, RailIconMinimize, RailIconPlus, RailIconX } from './railIcons'

// ─────────────────────────────────────────────────────────────
// 常量与持久化
// ─────────────────────────────────────────────────────────────

const LS_KEY = 'clawsnext_right_panel_state'

const MIN_WIDTH = 360
const MAX_WIDTH = 560
const DEFAULT_WIDTH = 460
const HOME_ID = 'home'

/** 面板主体与 Tab 的 DOM id：供 role="tabpanel" 与 aria-labelledby / controls 关联 */
const RAIL_PANEL_BODY_ID = 'rail-panel-body'
function railTabDomId(panelId: string): string {
  return `rail-tab-${panelId}`
}

interface RailPanelState {
  activeId: string
  open: boolean
  fullscreen: boolean
  width: number
  /** 已打开的 tab（home 恒在）。tab 栏只放开着的，注册表是「可选清单」。 */
  opened: string[]
}

/** 宽度 clamp 到拖拽范围内；非有限数回落默认（localStorage 里的脏值兜底） */
function clampWidth(n: unknown): number {
  if (typeof n !== 'number' || !Number.isFinite(n)) return DEFAULT_WIDTH
  return Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, n))
}

function defaultState(): RailPanelState {
  return {
    activeId: HOME_ID,
    open: false,
    fullscreen: false,
    width: DEFAULT_WIDTH,
    // 外壳视觉 = assistant-ui 双栏（侧栏 + 对话区），右侧面板默认收起；
    // 头部 ⤢ 按钮可再展开，tab 清单保留。
    opened: [HOME_ID, 'tree', 'tokens'],
  }
}

/** 读 localStorage 里的 opened 列表：只留非空字符串，且 home 恒在。 */
function readOpened(value: unknown): string[] {
  const ids = Array.isArray(value)
    ? value.filter((v): v is string => typeof v === 'string' && v.length > 0)
    : []
  return ids.includes(HOME_ID) ? ids : [HOME_ID, ...ids]
}

/**
 * 读 localStorage：任何解析失败都静默回落到默认态（面板必须永远可用）。
 * activeId 的注册表校验不在这里做 —— 注册表可能尚未就绪，交给渲染期派生。
 */
function readPersisted(): RailPanelState {
  try {
    const raw = localStorage.getItem(LS_KEY)
    if (!raw) return defaultState()
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return defaultState()
    const obj = parsed as Record<string, unknown>
    return {
      activeId: typeof obj.activeId === 'string' && obj.activeId ? obj.activeId : HOME_ID,
      open: obj.open !== false,
      fullscreen: obj.fullscreen === true,
      width: clampWidth(obj.width),
      opened: readOpened(obj.opened),
    }
  } catch {
    return defaultState()
  }
}

function writePersisted(next: RailPanelState): void {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(next))
  } catch {
    // 隐私模式 / 配额满：持久化失败不影响本次会话内的开关
  }
}

// ─────────────────────────────────────────────────────────────
// 组件
// ─────────────────────────────────────────────────────────────

export interface RightRailProps {
  /** 与 ChatPanel 同类型：会话树面板的数据源（取末尾 16 条） */
  timeline?: TimelineEntry[]
  /** 与 ChatPanel 同类型：Token 用量面板的数据源 */
  tokenUsage?: RailTokenUsage | null
}

export function RightRail({ timeline, tokenUsage }: RightRailProps = {}) {
  const { t } = useLanguage()
  const panels = useRailPanels()

  // ── 注册内置面板（home + 6 个空槽）──
  // 依赖 t：语言切换时用新文案覆盖同 id 定义（registerRailPanel 幂等）。
  useEffect(() => registerAllRailPanels(t), [t])

  // ── 注册数据面板（tree / tokens）──
  // 数据变化时以新闭包覆盖同 id 定义，不会堆积重复 tab。
  useEffect(() => registerDataRailPanels(t, timeline, tokenUsage), [t, timeline, tokenUsage])

  // ── 唯一权威状态 ──
  // 用 lazy useState 初始化：每次挂载只读一次 localStorage，且解析结果同时供
  // 下面四个 useState 使用（不能靠 useRef.current 在懒初始化闭包里 narrowing）。
  const [boot] = useState<RailPanelState>(readPersisted)
  const [activeId, setActiveId] = useState<string>(boot.activeId)
  const [open, setOpen] = useState<boolean>(boot.open)
  const [fullscreen, setFullscreen] = useState<boolean>(boot.fullscreen)
  const [width, setWidth] = useState<number>(boot.width)
  const [isResizing, setIsResizing] = useState(false)
  /**
   * 已打开的 tab。面板是「从起始页按需打开」的 —— 注册表只是可选清单，
   * tab 栏不放全部面板（否则 9 个 tab 挤在 460px 里，纯噪音）。
   * home 常驻、不可关。
   */
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set(boot.opened))

  const visiblePanels = useMemo(
    () => panels.filter(p => p.id === HOME_ID || opened.has(p.id)),
    [panels, opened],
  )

  // 注册表里不存在该 id（被注销 / 拼错 / 被关掉）→ 回落到 home。
  // 派生值而非再写一次 state：避免 setState-in-render 循环。
  const resolvedId = useMemo(
    () => (visiblePanels.some(p => p.id === activeId) ? activeId : HOME_ID),
    [activeId, visiblePanels],
  )

  const activePanel: RailPanelDef | null = visiblePanels.find(p => p.id === resolvedId) ?? null

  // 持久化：每次**用户可见状态**变化写一次。
  useEffect(() => {
    writePersisted({
      activeId: resolvedId,
      open,
      fullscreen,
      width,
      opened: Array.from(opened),
    })
  }, [resolvedId, open, fullscreen, width, opened])

  // 把开合状态单向镜像给 railRegistry：顶栏那枚开关按它画方向与 aria-expanded。
  useEffect(() => {
    setRailPanelOpen(open)
  }, [open])

  // 卸载（换壳 / 测试）时把镜像复位，避免下一次挂载前读到过期的 true。
  useEffect(() => () => setRailPanelOpen(false), [])

  /**
   * 把面板占用的水平空间广播成一个 CSS 变量（`--rail-offset`）。
   *
   * 为什么需要：`.desktop-toolbar-dock` 是 `position: fixed; right: 20px`，贴的是
   * **视口**右缘；面板一开它就落在面板底下（面板 z30 > dock z10），整条工具条
   * 直接消失。它的挂载位置又不能挪（见 App.tsx 那段关于 .chat-area 栈叠上下文的
   * 注释），所以只能在右侧让位 —— 而宽度是拖拽产生的内联值，CSS 读不到，
   * 必须由本组件写出来。
   *
   * 取值：展开时 = 面板宽 + 面板右外边距 10；收起 / 全屏时 = 0（收起无遮挡；
   * 全屏时聊天区已被压到 0 宽，工具条本就不该出现）。
   */
  useEffect(() => {
    const offset = open && !fullscreen ? `${width + 10}px` : '0px'
    document.documentElement.style.setProperty('--rail-offset', offset)
    return () => {
      document.documentElement.style.removeProperty('--rail-offset')
    }
  }, [open, fullscreen, width])

  // ── 命令式通道订阅 ──
  const close = useCallback(() => setOpen(false), [])

  /**
   * 打开某个面板：把它加进 tab 栏、切为激活、并展开面板。
   * 「打开」是幂等的 —— 已在 tab 栏里就只是切过去。
   */
  const openTab = useCallback((id: string) => {
    setOpened(prev => {
      if (prev.has(id)) return prev
      const next = new Set(prev)
      next.add(id)
      return next
    })
    setActiveId(id)
    setOpen(true)
  }, [])

  useEffect(() => {
    return subscribeRailPanelRequest((req: RailPanelRequest) => {
      switch (req.kind) {
        case 'open':
          // 未知 id 直接忽略：不允许外部把面板切到「注册表里不存在」的空态。
          if (hasRailPanel(req.id)) openTab(req.id)
          break
        case 'toggle':
          if (hasRailPanel(req.id)) {
            // 已是「该 tab + 面板打开」→ 收起整个面板（与点击激活 tab 同义）；
            // 否则切到该 tab 并展开。关的是隐藏态的面板时也必然是「展开」。
            if (open && resolvedId === req.id) setOpen(false)
            else openTab(req.id)
          }
          break
        case 'close':
          setOpen(false)
          break
      }
    })
  }, [open, resolvedId, openTab])

  // ── Escape 收起面板（仅面板打开时挂监听，卸载/关闭即移除）──
  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // 不 preventDefault / stopPropagation：其它浮层（模态、命令面板）
        // 也依赖 Escape 自关，这里只是把面板一并收起。
        setOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open])

  // ── 拖拽调宽 ──
  // pointerdown 时记起点，window 上挂 pointermove / pointerup；
  // pointerup 必须移除两个监听（否则下次拖拽会叠加多组 handler）。
  const startResize = useCallback(
    (e: React.PointerEvent) => {
      if (fullscreen) return
      e.preventDefault()
      setIsResizing(true)
      const startX = e.clientX
      const startWidth = width

      const onMove = (ev: PointerEvent) => {
        // 面板在右侧：向左拖（clientX 变小）= 变宽
        setWidth(clampWidth(startWidth + (startX - ev.clientX)))
      }
      const onUp = () => {
        setIsResizing(false)
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('pointerup', onUp)
      }

      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', onUp)
    },
    [width, fullscreen],
  )

  // 关闭某个 tab：从 tab 栏移除；关的是当前 tab 则退回 home。
  // 再次经 openRailPanel(id) 打开时会自动恢复该 tab。
  const closeTab = useCallback((id: string) => {
    if (id === HOME_ID) return
    setOpened(prev => {
      if (!prev.has(id)) return prev
      const next = new Set(prev)
      next.delete(id)
      return next
    })
    setActiveId(prev => (prev === id ? HOME_ID : prev))
  }, [])

  // ── 渲染 ──
  if (!open) {
    return (
      <div className="rail-restore-slot">
        <button
          type="button"
          className="rail-restore"
          title={t('rail.showPanel')}
          aria-label={t('rail.showPanel')}
          onClick={() => setOpen(true)}
        >
          <IconPanelToggle size={16} side="right" dir="left" />
          <span className="rail-restore-label">{t('rail.showPanel')}</span>
          <span className="rail-tip" role="tooltip">
            {t('rail.showPanel')}
          </span>
        </button>
      </div>
    )
  }

  // × 只在 tab 数 > 1 时显示；home 是常驻起始页，不提供关闭
  const showClose = visiblePanels.length > 1

  return (
    <aside
      className={`rail-panel${isResizing ? ' is-resizing' : ''}${
        fullscreen ? ' is-fullscreen' : ''
      }`}
      /* 全屏不写内联宽度：交给 .is-fullscreen 用 flex 吃掉行内剩余空间。
         写死 100% 会按 .app-body 整行算宽度，多出左侧栏那 260px 被裁在屏幕外。 */
      style={fullscreen ? undefined : { width: `${width}px` }}
      aria-label={t('rail.panelLabel')}
    >
      {!fullscreen && (
        <div
          className="rail-resize"
          role="separator"
          aria-orientation="vertical"
          aria-label={t('rail.resizeHandle')}
          title={t('rail.resizeHandle')}
          onPointerDown={startResize}
        />
      )}

      {/* 顶栏同高的一条：右栏展开时它占住窗口右上角，没有拖动区就拖不动窗口。
          按钮（tab / 全屏 / 收起）默认阻断拖动，空白处可拖。 */}
      <div className="rail-tabs" data-tauri-drag-region="deep">
        <div className="rail-tablist" role="tablist" aria-label={t('rail.panelLabel')}>
          {visiblePanels.map(panel => {
            const isActive = panel.id === resolvedId
            return (
              <div key={panel.id} className={`rail-tab${isActive ? ' is-active' : ''}`}>
                <button
                  type="button"
                  id={railTabDomId(panel.id)}
                  role="tab"
                  aria-selected={isActive}
                  aria-controls={RAIL_PANEL_BODY_ID}
                  tabIndex={isActive ? 0 : -1}
                  className="rail-tab-main"
                  onClick={() => setActiveId(panel.id)}
                >
                  <span className="rail-tab-icon">{panel.icon}</span>
                  <span className="rail-tab-title">{panel.label}</span>
                  {typeof panel.badge === 'number' && panel.badge > 0 && (
                    <span className="rail-badge" aria-hidden="true">
                      {panel.badge > 99 ? '99+' : panel.badge}
                    </span>
                  )}
                </button>
                {showClose && panel.id !== HOME_ID && (
                  <button
                    type="button"
                    className="rail-tab-close"
                    title={t('rail.closeTab')}
                    aria-label={t('rail.closeTab')}
                    onClick={() => closeTab(panel.id)}
                  >
                    <RailIconX size={12} />
                  </button>
                )}
              </div>
            )
          })}
          <button
            type="button"
            className="rail-tab-add"
            title={t('rail.addTab')}
            aria-label={t('rail.addTab')}
            onClick={() => setActiveId(HOME_ID)}
          >
            <RailIconPlus size={16} />
          </button>
        </div>

        <div className="rail-tab-actions">
          <button
            type="button"
            className="rail-tab-action"
            title={fullscreen ? t('rail.exitFullscreen') : t('rail.fullscreen')}
            aria-label={fullscreen ? t('rail.exitFullscreen') : t('rail.fullscreen')}
            aria-pressed={fullscreen}
            onClick={() => setFullscreen(v => !v)}
          >
            {fullscreen ? <RailIconMinimize size={16} /> : <RailIconMaximize size={16} />}
          </button>
          <button
            type="button"
            className="rail-tab-action"
            title={t('rail.hidePanel')}
            aria-label={t('rail.hidePanel')}
            onClick={() => {
              // 收起即复位全屏：下次展开回到用户记忆的宽度
              setFullscreen(false)
              close()
            }}
          >
            <IconPanelToggle size={16} side="right" dir="right" />
          </button>
        </div>
      </div>

      <div
        id={RAIL_PANEL_BODY_ID}
        className="rail-body"
        role="tabpanel"
        aria-labelledby={railTabDomId(resolvedId)}
      >
        {activePanel ? activePanel.render({ close }) : null}
      </div>
    </aside>
  )
}
