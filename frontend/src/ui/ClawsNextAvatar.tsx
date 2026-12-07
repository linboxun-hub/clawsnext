/**
 * ClawsNextAvatar — ClawsNext 虚拟形象（狐首）
 *
 * 狐首剪影为脸（与应用图标同形）：
 *   实心头 = 颅形，两只斜眼 = 目
 *   眼睛靠 <mask> 镂空（黑 = 挖空），不依赖背景色，深/浅主题都不穿帮。
 *
 * 单色纪律：情绪只用运动表达，永不变色（跟随主题 fg）。
 * 目形变体是结构姿态：prefers-reduced-motion 下动画关闭，状态仍可读。
 *
 * 状态机（Agent 运行时 → 形象状态）：
 *   idle      会话空闲          呼吸 + 定期眨眼
 *   thinking  LLM 调用中        眼珠左右巡视 + 头部轻摆
 *   working   工具执行中        双竖均衡器（相位错开）
 *   streaming 流式输出中        轻快起伏 + 频密眨眼
 *   confirm   等待用户确认      目睁大 + 注意力脉冲
 *   success   回合成功          跃起 + 笑眼弧
 *   error     错误/重试耗尽     目扁平 + 摇头（不变红）
 *   sleep     空闲超时          闭目 + 深呼吸
 *
 * 使用：
 *   <ClawsNextAvatar state="idle" size={40} />
 *   <ClawsNextAvatar state="idle" size={40} gaze={{ x: 0.3, y: -0.2 }} />
 */

import { useId } from 'react'
import { useTheme } from '../hooks/useTheme'
import '../styles/avatar.css'

export type ClawsNextAvatarState =
  'idle' | 'thinking' | 'working' | 'streaming' | 'confirm' | 'success' | 'error' | 'sleep'

interface ClawsNextAvatarProps {
  state?: ClawsNextAvatarState
  size?: number
  className?: string
  /** 注视方向（归一化 -1~1）：x 左右偏移、y 上下偏移 + 俯仰缩短。缺省时眼睛只走状态动画。 */
  gaze?: { x: number; y: number }
}

/** 狐首剪影轮廓（与应用图标同形）：实心头，眼睛靠 <mask> 镂空。 */
const FOX_HEAD =
  'M128 32 L157.9 86.4 L214.4 66.1 L191 131.2 L220.8 195.2 L156.8 178.1 L128 227.2 L99.2 178.1 L35.2 195.2 L65.1 131.2 L41.6 66.1 L98.1 86.4 Z'

/** 眼窝基准位（256 用户单位，狐眼所在处） */
const EYE_X = [108, 148]
const EYE_Y = 141

/** 目形变体（结构姿态）——镂空三角眼；arc 为弧形笑眼（描边式） */
const EYES: Record<string, { d: (x: number, y: number) => string; stroke?: number }> = {
  bar: { d: (x, y) => `M${x + 10} ${y - 17} L${x - 14} ${y - 1} L${x + 4} ${y + 19} Z` },
  wide: { d: (x, y) => `M${x + 14} ${y - 23} L${x - 19} ${y - 1} L${x + 6} ${y + 26} Z` },
  arc: { d: (x, y) => `M${x - 15} ${y + 8} Q${x} ${y - 24} ${x + 15} ${y + 8}`, stroke: 20 },
  flat: { d: (x, y) => `M${x + 13} ${y - 6} L${x - 15} ${y + 3} L${x + 5} ${y + 12} Z` },
  closed: { d: (x, y) => `M${x + 11} ${y - 4} L${x - 13} ${y + 4} L${x + 4} ${y + 7} Z` },
}

const STATE_EYE: Record<ClawsNextAvatarState, keyof typeof EYES> = {
  idle: 'bar',
  thinking: 'bar',
  working: 'bar',
  streaming: 'bar',
  confirm: 'wide',
  success: 'arc',
  error: 'flat',
  sleep: 'closed',
}

export function ClawsNextAvatar({
  state = 'idle',
  size = 40,
  className,
  gaze,
}: ClawsNextAvatarProps) {
  const { theme } = useTheme()
  // 描边色随主题明暗走：dark 近白 / light 深蓝墨 / fresh 黑。
  // fresh 不可复用 light 的 #1a1a2e：晨雾青白底上深蓝墨发灰、压不住 logo
  // （2026-10-13 定：.title-bar-left 的 logo 在清新主题下用黑色）。
  const fg = theme === 'dark' ? '#f5f5fa' : theme === 'fresh' ? '#000000' : '#1a1a2e'
  const eyeShape = EYES[STATE_EYE[state]]
  const eye = eyeShape.d
  // mask id 必须逐实例唯一（执行轨迹里可能同时渲染多个头像）→ useId
  const maskId = useId().replace(/:/g, '')

  // 注视偏移（SVG 用户单位，随 viewBox 256 缩放）：三角眼间距窄，幅度比竖线眼收敛
  const gx = gaze?.x ?? 0
  const gy = gaze?.y ?? 0
  const gazeTransform = `translate(${gx * 7}px, ${gy * 5}px) scaleY(${1 - Math.abs(gy) * 0.18})`

  return (
    <svg
      className={`nv-st-${state}${className ? ' ' + className : ''}`}
      width={size}
      height={size}
      viewBox="0 0 256 256"
      fill="none"
      role="img"
      aria-label={`ClawsNext ${state}`}
      style={{ display: 'block', flexShrink: 0 }}
    >
      <defs>
        {/* 白 = 保留，黑 = 挖空 → 眼睛是真镂空，不依赖背景色。
            动画组 .nv-whole 必须**留在 mask 内**：呼吸/摇头动的是头，
            眼在 mask 里若不跟着一起动，狐狸头一转眼就飘出去了。 */}
        <mask id={maskId}>
          <g className="nv-whole">
            <path d={FOX_HEAD} fill="#fff" />
            <g className="nv-gaze" style={{ transform: gazeTransform }}>
              <path
                className="nv-eye l"
                d={eye(EYE_X[0], EYE_Y)}
                fill="#000"
                stroke={eyeShape.stroke ? '#000' : undefined}
                strokeWidth={eyeShape.stroke}
              />
              <path
                className="nv-eye r"
                d={eye(EYE_X[1], EYE_Y)}
                fill="#000"
                stroke={eyeShape.stroke ? '#000' : undefined}
                strokeWidth={eyeShape.stroke}
              />
            </g>
          </g>
        </mask>
      </defs>
      <path d={FOX_HEAD} fill={fg} mask={`url(#${maskId})`} />
    </svg>
  )
}
