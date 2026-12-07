/**
 * 思考行（StatG 口径）—— 挂在助手回复**尾部**：
 *
 *   [状态球] 3.2s · 2 running tasks · Thinking…  ⌄
 *   └ 展开：12.5px/1.8 的推理全文（缩进 32px，超 180px 自己滚动）
 *
 * 球用官方 npm 包 thinking-orbs（MIT © Jakub Antalik，
 * https://github.com/Jakubantalik/thinking-orbs）。包内 preset 只对 20 / 32 / 64
 * 三档调参，这里统一用 20（inline 档），需要更小尺寸时走 CSS 缩放，不喂非法 size。
 */
import { useEffect, useState } from 'react'
import { IconChevronRight } from '../../ui/Icons'
import { ThinkingOrb as BaseOrb, type OrbState } from 'thinking-orbs'
import { resolveTurnDuration, type TurnMeta } from '../../core/types'

export type { OrbState }

const BASE = 20

/** 官方组件包装：固定 20px preset + 深色墨色（应用只有深色主题），
    尺寸差异交给 CSS（canvas 内部仍按 20 档绘制）。 */
export function ThinkingOrb({
  state,
  size = BASE,
  animate = true,
}: {
  state: OrbState
  size?: number
  animate?: boolean
}) {
  return (
    <BaseOrb
      state={state}
      size={BASE}
      theme="dark"
      paused={!animate}
      className="think-orb"
      style={{ width: size, height: size }}
      aria-hidden="true"
    />
  )
}

export interface ThinkingTailRowProps {
  /** 推理全文（thinking 段拼接） */
  text: string
  /** 本轮是否仍在执行 */
  running: boolean
  /** 本轮耗时（ms）。显式给定时用它（一次性快照 / 测试），不给则由本行自走 */
  elapsedMs?: number
  /** 本轮元数据：时长唯一出口 resolveTurnDuration（起点 / 后端权威总耗时） */
  turnMeta?: TurnMeta | null
  /** 球的状态：思考 / 工具 / 写答复 */
  orbState: OrbState
  /** 正在跑的工具数（>0 时行内多一段 "N running task"） */
  runningTasks?: number
}

export function ThinkingTailRow({
  text,
  running,
  elapsedMs,
  turnMeta,
  orbState,
  runningTasks = 0,
}: ThinkingTailRowProps) {
  const [open, setOpen] = useState(false)
  // 计时在行内 tick（100ms）。此前由 ChatPanel 持有并 setState —— 每跳重渲染整个
  // 会话（全部 Markdown 重新解析），执行中打字明显卡顿；状态栏自己走表后，
  // 执行期的重渲染范围缩到这一行。
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!running || elapsedMs != null) return
    const id = setInterval(() => setNow(Date.now()), 100)
    return () => clearInterval(id)
  }, [running, elapsedMs])
  const ms = elapsedMs ?? resolveTurnDuration(turnMeta, now)
  const secs = (Math.max(0, ms) / 1000).toFixed(1) + 's'
  // 本轮结束即整行收起：状态栏只描述「正在进行」，回复结束后再挂一行
  // 「Thought」纯属残留噪声。
  if (!running) return null
  return (
    <div className={`think-row${open ? ' open' : ''}${running ? '' : ' done'}`}>
      <button
        type="button"
        className="think-head"
        aria-expanded={open}
        onClick={() => setOpen(o => !o)}
      >
        {/* 球在状态行第一个字符位（v57）：行首是「正在发生什么」，其后才是数字 */}
        <ThinkingOrb state={orbState} size={16} />
        <span className="think-time">{secs}</span>
        <span className="think-sep">·</span>
        {runningTasks > 0 && (
          <>
            <span className="think-tasks">
              {runningTasks} running task{runningTasks > 1 ? 's' : ''}
            </span>
            <span className="think-sep">·</span>
          </>
        )}
        <span className="think-label">{running ? 'Thinking…' : 'Thought'}</span>
        <IconChevronRight size={10} className="think-chev" />
      </button>
      {text && (
        <div className="think-fold">
          <div className="think-fold-in">
            <div className="think-fold-txt">{text}</div>
          </div>
        </div>
      )}
    </div>
  )
}
