/**
 * railIcons.tsx — 右侧工具条专用的内联 SVG 图标。
 *
 * 为什么不走 ui/Icons.tsx：本壳需要的一组图标（含“划线眼 / 睁眼”的隐藏键双形态）
 * 几何直接对齐 preview/right-rail-v1/index.html 的 `const I = {...}`（Lucide 几何），
 * 单独收在本文件里，避免和通用图标出口的语义漂移。
 *
 * 统一规格：viewBox 24、fill none、stroke currentColor、strokeWidth 1.6、
 * round 端点 —— 对应参照稿的 .fb-btn svg。线条图标不新增图标库依赖。
 */

import type { ReactNode } from 'react'

interface RailGlyphProps {
  size?: number
  children: ReactNode
}

function RailGlyph({ size = 18, children }: RailGlyphProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  )
}

type IconProps = { size?: number }

export function RailIconFiles({ size }: IconProps) {
  return (
    <RailGlyph size={size}>
      <path d="M15.5 2H8.6A1.6 1.6 0 0 0 7 3.6v12.8A1.6 1.6 0 0 0 8.6 18h9.8a1.6 1.6 0 0 0 1.6-1.6V6.5L15.5 2Z" />
      <path d="M15 2v5h5" />
      <path d="M3 7.6v12.8A1.6 1.6 0 0 0 4.6 22h9.8" />
    </RailGlyph>
  )
}

export function RailIconChanges({ size }: IconProps) {
  return (
    <RailGlyph size={size}>
      <circle cx="18" cy="18" r="3" />
      <circle cx="6" cy="6" r="3" />
      <path d="M13 6h3a2 2 0 0 1 2 2v7" />
      <path d="M11 18H8a2 2 0 0 1-2-2V9" />
    </RailGlyph>
  )
}

export function RailIconCommit({ size }: IconProps) {
  return (
    <RailGlyph size={size}>
      <circle cx="12" cy="12" r="3" />
      <path d="M3 12h6M15 12h6" />
    </RailGlyph>
  )
}

export function RailIconTerminal({ size }: IconProps) {
  return (
    <RailGlyph size={size}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="m7 11 2 2-2 2M11 15h4" />
    </RailGlyph>
  )
}

export function RailIconBrowser({ size }: IconProps) {
  return (
    <RailGlyph size={size}>
      <circle cx="12" cy="12" r="10" />
      <path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20" />
      <path d="M2 12h20" />
    </RailGlyph>
  )
}

export function RailIconTools({ size }: IconProps) {
  return (
    <RailGlyph size={size}>
      <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94Z" />
    </RailGlyph>
  )
}

/** 对话气泡（Side Chat 面板）：一张嘴里带三点的方框，与「终端」的方框区分 */
export function RailIconSideChat({ size }: IconProps) {
  return (
    <RailGlyph size={size}>
      <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5Z" />
      <path d="M8.5 11.5h.01M12 11.5h.01M15.5 11.5h.01" />
    </RailGlyph>
  )
}

/** 划线眼：隐藏工具条的静止形态 */
export function RailIconHide({ size }: IconProps) {
  return (
    <RailGlyph size={size}>
      <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" />
      <path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" />
      <path d="M6.61 6.61A13.53 13.53 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61" />
      <path d="M2 2l20 20" />
    </RailGlyph>
  )
}

/** 睁眼：隐藏键 hover 形态 / 恢复态 */
export function RailIconEye({ size }: IconProps) {
  return (
    <RailGlyph size={size}>
      <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7S2 12 2 12Z" />
      <circle cx="12" cy="12" r="3" />
    </RailGlyph>
  )
}

/** 收起面板的 chevron（指向消息区方向） */
export function RailIconCollapse({ size }: IconProps) {
  return (
    <RailGlyph size={size}>
      <path d="m9 18 6-6-6-6" />
    </RailGlyph>
  )
}

/**
 * 恢复钮不使用本文件的图标：右栏「打开」与 tab 栏「收起」必须同族，
 * 统一走 ui/Icons.tsx 的 IconPanelToggle（16 网格，side/dir 决定方向）。
 * 这里原有的一枚手写恢复图标与 IconPanelToggle 几何重复且已漂移，
 * 2026-11-19 删除。
 */

/** 全屏（Maximize2） */
export function RailIconMaximize({ size }: IconProps) {
  return (
    <RailGlyph size={size}>
      <path d="M15 3h6v6" />
      <path d="M9 21H3v-6" />
      <path d="M21 3l-7 7" />
      <path d="M3 21l7-7" />
    </RailGlyph>
  )
}

/** 退出全屏（Minimize2） */
export function RailIconMinimize({ size }: IconProps) {
  return (
    <RailGlyph size={size}>
      <path d="M4 14h6v6" />
      <path d="M20 10h-6V4" />
      <path d="M14 10l7-7" />
      <path d="M3 21l7-7" />
    </RailGlyph>
  )
}

/**
 * 注：原 RailIconPanelRightClose 已删除。
 * 它画的是 lucide **panel-right-open** 的路径（`m8 9 3 3-3 3` 向左的 chevron），
 * 名字叫 close、图形却是 open —— 导致它和主区顶栏的「展开右栏」按钮
 * 在 16px 下**完全一样**。现在统一走 ui/Icons.tsx 的 lucide 同族四枚：
 *   IconPanelLeftClose / IconPanelLeftOpen / IconPanelRightOpen / IconPanelRightClose
 */

/** 新建对话（Pencil） */
export function RailIconPencil({ size }: IconProps) {
  return (
    <RailGlyph size={size}>
      <path d="M21.17 6.81a1 1 0 0 0-3.99-3.99L3.84 16.17a2 2 0 0 0-.5.83l-1.32 4.35a.5.5 0 0 0 .62.63l4.36-1.32a2 2 0 0 0 .83-.5Z" />
      <path d="m15 5 4 4" />
    </RailGlyph>
  )
}

/** 搜索（Search） */
export function RailIconSearch({ size }: IconProps) {
  return (
    <RailGlyph size={size}>
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
    </RailGlyph>
  )
}

/** 快捷入口行尾箭头（ArrowRight） */
export function RailIconArrowRight({ size }: IconProps) {
  return (
    <RailGlyph size={size}>
      <path d="M5 12h14" />
      <path d="m12 5 7 7-7 7" />
    </RailGlyph>
  )
}

/** 会话树（Network） */
export function RailIconTree({ size }: IconProps) {
  return (
    <RailGlyph size={size}>
      <circle cx="6" cy="6" r="2" />
      <circle cx="6" cy="18" r="2" />
      <circle cx="18" cy="12" r="2" />
      <path d="M8 6h4a2 2 0 0 1 2 2v2" />
      <path d="M8 18h4a2 2 0 0 0 2-2v-2" />
    </RailGlyph>
  )
}

/** Token 用量（ChartLine） */
export function RailIconChart({ size }: IconProps) {
  return (
    <RailGlyph size={size}>
      <path d="M4 19V5" />
      <path d="M4 19h16" />
      <path d="M8 15l3-4 3 2 4-6" />
    </RailGlyph>
  )
}

/** 关闭标签（X） */
export function RailIconX({ size }: IconProps) {
  return (
    <RailGlyph size={size}>
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </RailGlyph>
  )
}

/** 新建标签（Plus） */
export function RailIconPlus({ size }: IconProps) {
  return (
    <RailGlyph size={size}>
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </RailGlyph>
  )
}
