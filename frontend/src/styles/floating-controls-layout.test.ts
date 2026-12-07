/**
 * 悬浮控件布局契约：后台任务角标与回底按钮。
 *
 * 2026-12-01 大王要求：
 *   · 任务角标从窗口右下角移到输入框左上方（参考 Step Code 底部输入区）；
 *   · 回底下拉钮从右下角移到输入框正上方中央。
 * 这里钉住「位置真源」与挂载点，避免以后又改回 fixed 右下角。
 */

import { describe, expect, it } from 'vitest'

const { readFileSync } = (await import('node:' + 'fs')) as {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readFileSync: (p: any, enc: string) => string
}
const read = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8')
const stripComments = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, '')
const ruleBody = (css: string, selector: string): string => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`${escaped}\\s*\\{([^}]*)\\}`, 's').exec(stripComments(css))?.[1] ?? ''
}

const chatPanelSrc = read('../main-window/chat/ChatPanel.tsx')
const appSrc = read('../main-window/App.tsx')
const chatShellCss = read('../styles/chat-shell.css')
const chatMessagesCss = read('../styles/chat-messages.css')
const chatInputCss = read('../styles/chat-input.css')
const backgroundCss = read('../styles/background-tasks.css')

describe('悬浮控件布局', () => {
  it('后台任务入口挂在 ChatPanel 的输入 dock 内，不再由 App 全局 fixed 渲染', () => {
    expect(chatPanelSrc).toContain('<BackgroundTasksPanel executionStage={executionStage} />')
    expect(chatPanelSrc.indexOf('<BackgroundTasksPanel')).toBeGreaterThan(
      chatPanelSrc.indexOf('chat-input-dock'),
    )
    expect(appSrc).not.toContain('<BackgroundTasksPanel')
  })

  it('输入 dock 是绝对定位入口的包含块', () => {
    const dock = ruleBody(chatShellCss, '.chat-shell .chat-input-dock')
    expect(dock).toMatch(/position:\s*relative/)
  })

  it('任务角标浮在输入框左上方，左缘与输入卡 16px 内距对齐', () => {
    const anchor = ruleBody(backgroundCss, '.bgt-anchor')
    expect(anchor).toMatch(/position:\s*absolute/)
    expect(anchor).toMatch(/left:\s*16px/)
    expect(anchor).toMatch(/bottom:\s*calc\(100%\s*\+\s*10px\)/)
  })

  it('追加队列入口移到左侧，与后台任务摘要并排', () => {
    const rail = ruleBody(chatInputCss, '.input-append-queue-rail')
    expect(rail).toMatch(/position:\s*absolute/)
    expect(rail).toMatch(/left:\s*16px/)
    expect(rail).not.toMatch(/right:\s*max/)
    expect(backgroundCss).toMatch(
      /\.chat-input-dock:has\(\.input-append-queue-rail\)\s+\.bgt-anchor\s*\{[^}]*left:\s*54px/,
    )
  })

  it('追加队列弹层向左入口的右侧展开', () => {
    const popover = ruleBody(chatInputCss, '.input-append-queue-popover')
    expect(popover).toMatch(/left:\s*0/)
    expect(popover).not.toMatch(/right:\s*0/)
  })

  it('回底按钮浮在输入框正上方中央，不再钉右下角', () => {
    const jump = ruleBody(chatMessagesCss, '.chat-jump-bottom')
    expect(jump).toMatch(/left:\s*50%/)
    expect(jump).toMatch(/bottom:\s*12px/)
    expect(jump).toMatch(/transform:\s*translateX\(-50%\)/)
    expect(jump).not.toMatch(/right:\s*20px/)
  })

  it('回底进场动画保留水平居中，不在动画期间跳回右边', () => {
    expect(chatMessagesCss).toMatch(
      /@keyframes chat-jump-bottom-in\s*\{[\s\S]*?translate\(-50%,\s*4px\)/,
    )
    expect(chatMessagesCss).toMatch(
      /@keyframes chat-jump-bottom-in\s*\{[\s\S]*?translate\(-50%,\s*0\)/,
    )
  })
})
