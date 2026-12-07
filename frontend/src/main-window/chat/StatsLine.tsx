/**
 * 输入卡下方的状态行（harness `session-stats.tsx` 第 250–290 行的复刻）。
 *
 * 设计约定：
 * - 只读展示，纯展示组件；数据全部由调用方从**已有 props / 已有派生字段**算好传入，
 *   组件自身不发任何请求（与 harness 的 deriveSessionStats 不同：本项目的中文文案
 *   直接写死，不引入 locales 词条）。
 * - 四类数据（速度 / 缓存命中 / 上下文）任一段缺失即隐藏该段，全部缺失返回 `null`
 *   （不占位）；绝不把「无读数」渲染成 0 这样的假数。
 * - 视觉 token 严格走 chat-input.css 的 `.stats-line*` 规则：字号 --fz-xs、
 *   颜色 --fg-4、分隔线 --line-3、闪电 --ember、缓存图标 --accent、
 *   上下文超 80% → --ember、超 95% → --error。
 */

import type { ReactNode } from 'react'
import { formatTokens } from '../../ui/tokenFormat'

export interface StatsLineProps {
  /** 解码速度（tok/s），0 或未定义时不显示该段 */
  tokensPerSecond?: number
  /** 缓存命中百分比 0-100 */
  cacheHitPercent?: number
  /** 上下文已用 token */
  contextUsed?: number
  /** 上下文上限 token */
  contextLimit?: number
}

/** 有限数字守卫：NaN / Infinity / undefined 一律视为「无读数」。 */
function hasNumber(v: number | undefined): v is number {
  return typeof v === 'number' && Number.isFinite(v)
}

/** 解码速度格式：≥10 取整，<10 保留一位小数（与 harness 同口径）。 */
function formatSpeed(tps: number): string {
  return tps >= 10 ? String(Math.round(tps)) : String(Math.round(tps * 10) / 10)
}

/* 图标全部内联 SVG：viewBox 24、描边 1.6、round cap/join，颜色由 CSS currentColor 决定。 */
const ICON_PROPS = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.6,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
}

/** 统计图标（harness 左侧 BarChart2Icon） */
function StatsGlyph() {
  return (
    <svg className="stats-line-glyph" {...ICON_PROPS}>
      <line x1="18" y1="20" x2="18" y2="10" />
      <line x1="12" y1="20" x2="12" y2="4" />
      <line x1="6" y1="20" x2="6" y2="14" />
    </svg>
  )
}

/** 闪电图标（解码速度，--ember） */
function ZapGlyph() {
  return (
    <svg className="stats-line-zap" {...ICON_PROPS}>
      <path d="M13 2 3 14h7l-1 8 10-12h-7l1-8z" />
    </svg>
  )
}

/** 数据库图标（缓存命中，--accent） */
function DatabaseGlyph() {
  return (
    <svg className="stats-line-cache" {...ICON_PROPS}>
      <ellipse cx="12" cy="5" rx="9" ry="3" />
      <path d="M3 5v14a9 3 0 0 0 18 0V5" />
      <path d="M3 12a9 3 0 0 0 18 0" />
    </svg>
  )
}

export function StatsLine({
  tokensPerSecond,
  cacheHitPercent,
  contextUsed,
  contextLimit,
}: StatsLineProps): JSX.Element | null {
  // 先把「有无读数」收敛成 null，再决定渲染；缓存百分比夹在 0-100 防脏数据。
  const speed = hasNumber(tokensPerSecond) && tokensPerSecond > 0 ? tokensPerSecond : null
  /**
   * 缓存命中：取整后为 0 的整段隐藏。
   *
   * 为什么不是「显示 0%」：真实值 200/100000 = 0.2%，四舍五入成 0% 是一句谎话
   * （用户会以为缓存完全没命中）；而哨兵 0xffffffff 那种「无读数」在调用方已经
   * 被过滤成 undefined。两种情形都该让这一段消失，而不是印一个 0 上去。
   * 与 ctx 弹窗、StatusBar 同口径（不得出现 0% 假读数）。
   */
  const cacheRounded = hasNumber(cacheHitPercent) ? Math.round(cacheHitPercent) : null
  const cache = cacheRounded !== null && cacheRounded >= 1 ? Math.min(100, cacheRounded) : null
  const used = hasNumber(contextUsed) && contextUsed >= 0 ? contextUsed : null
  const limit = hasNumber(contextLimit) && contextLimit > 0 ? contextLimit : null

  const parts: Array<{ key: string; node: ReactNode }> = []

  if (speed !== null) {
    parts.push({
      key: 'speed',
      node: (
        <span className="stats-line-item">
          <ZapGlyph />
          <span className="stats-line-num">{formatSpeed(speed)}</span>
          <span>tok/s</span>
        </span>
      ),
    })
  }

  if (cache !== null) {
    parts.push({
      key: 'cache',
      node: (
        <span className="stats-line-item">
          <DatabaseGlyph />
          <span className="stats-line-num">缓存命中 {cache}%</span>
        </span>
      ),
    })
  }

  if (used !== null && limit !== null) {
    const ratio = used / limit
    const tone = ratio > 0.95 ? ' is-critical' : ratio > 0.8 ? ' is-warn' : ''
    parts.push({
      key: 'context',
      node: (
        <span className={`stats-line-item stats-line-ctx${tone}`}>
          <span>上下文</span>
          <span className="stats-line-num">
            {formatTokens(used)}/{formatTokens(limit)}
          </span>
        </span>
      ),
    })
  }

  // 三段全无读数 → 不占位（不渲染空行，也不留 4px 内距的坑）。
  if (parts.length === 0) return null

  return (
    <div className="stats-line">
      <StatsGlyph />
      {parts.map((part, index) => (
        <span className="stats-line-part" key={part.key}>
          {index > 0 && (
            <span className="stats-line-sep" aria-hidden="true">
              |
            </span>
          )}
          {part.node}
        </span>
      ))}
    </div>
  )
}
