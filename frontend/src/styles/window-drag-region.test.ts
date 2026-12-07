/**
 * 窗口拖动区契约（2026-11-19）。
 *
 * 背景：v4 换壳把 layout/TitleBar.tsx 删了，顶栏合并成 ChatPanel 里的一条
 * 40px 带，但 `data-tauri-drag-region` 随 TitleBar 一起消失了 —— 整窗没有
 * 任何拖动区，鼠标拖不动窗口（Tauri 2 只在带该属性的元素上发起
 * plugin:window|start_dragging）。
 *
 * 语义（tauri 2.11 src/window/scripts/drag.js）：
 *   data-tauri-drag-region          → 只有直接点在该元素上才拖
 *   data-tauri-drag-region="deep"   → 子树任意位置都拖；button / a / input
 *                                     等可点击元素**自身没有该属性时阻断拖动**
 * 所以顶栏用 "deep"，按钮照常可点。
 */
import { describe, expect, it } from 'vitest'

const { readFileSync } = (await import('node:' + 'fs')) as {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readFileSync: (p: any, enc: string) => string
}

const read = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8')

const chatPanel = read('../main-window/chat/ChatPanel.tsx')
const rightRail = read('../main-window/shell/RightRail.tsx')

describe('窗口拖动区', () => {
  it('顶栏整条可拖（含标题、island 留白）', () => {
    expect(chatPanel).toMatch(/<div className="chat-header" data-tauri-drag-region="deep">/)
  })

  it('侧栏品牌行可拖（收起/展开按钮仍是可点击元素，不会被吞）', () => {
    expect(chatPanel).toMatch(/<div className="sb-top" data-tauri-drag-region="deep">/)
  })

  it('右栏 tab 栏可拖（展开时它占住窗口右上角）', () => {
    expect(rightRail).toMatch(/className="rail-tabs" data-tauri-drag-region="deep"/)
  })

  it('用的是 "deep"：裸属性只覆盖元素自身的空白，点文字就断', () => {
    const regions = [...chatPanel.matchAll(/data-tauri-drag-region(?:="([^"]*)")?/g)].map(
      m => m[1] ?? '',
    )
    expect(regions.length).toBeGreaterThanOrEqual(2)
    for (const v of regions) expect(v).toBe('deep')
  })
})
