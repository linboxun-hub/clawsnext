/**
 * RailPanelEmpty — 右侧面板的**统一空槽占位**。
 *
 * 空槽阶段的纪律：面板里不放任何 mock 列表 / 假文件树 / 假终端输出。
 * 每个面板只渲染这一块：一个安静的小图标 + 面板名 + 一行「以后这里接什么」。
 * 不画边框卡片、不画虚线框（ui-design 判据：留白即分区）。
 */

import type { ReactNode } from 'react'

export interface RailPanelEmptyProps {
  /** 面板标题（调用方已翻译） */
  title: string
  /** 可选的一行说明：这个槽以后接什么 */
  hint?: string
  /** 可选小图标（18×18 线性图标） */
  icon?: ReactNode
}

export function RailPanelEmpty({ title, hint, icon }: RailPanelEmptyProps) {
  return (
    <div className="rail-empty">
      {icon && <div className="rail-empty-icon">{icon}</div>}
      <div className="rail-empty-title">{title}</div>
      {hint && <div className="rail-empty-hint">{hint}</div>}
    </div>
  )
}
