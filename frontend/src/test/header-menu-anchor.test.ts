/**
 * ⋯ 菜单定位（menuAnchor）的几何回归。
 *
 * 2026-11-26 实测的 bug：顶栏那枚 ⋯ 点了「没反应」。真相是菜单**渲染到了窗口外**——
 * 旧实现永远向上展开（`bottom = innerHeight - r.top + 6`），而顶栏触发钮就在窗口
 * 最上沿（y=6），上方剩余 0px，于是一块 214px 高的菜单从 y=-214 挂到 y=0。
 * CDP 量到的 rect 是 `{top: -214, bottom: 0}`，`aria-expanded` 其实翻成了 true。
 *
 * 既有的接线契约测试只断言源码里出现过什么字符串，没有一个量过几何，所以这条
 * 全程漏掉。这里把两个真实锚点（侧栏底部 y=752 / 顶栏 y=6，均为 CDP 实测值）
 * 钉成用例：无论触发钮贴在哪一边，菜单都必须落在视口内。
 */

import { describe, expect, it } from 'vitest'
import { menuAnchor, MENU_MIN_WIDTH } from '../main-window/chat/menuAnchor'

/**
 * 把 anchor 还原成菜单矩形。高 214 / 宽 188 是 2026-11-26 在真机量到的实测值。
 *
 * `bottom` 是 CSS 语义——距**视口底部**的距离，所以元素的底边在
 * `vh - bottom`；`top` 则是距视口顶部，底边在 `top + h`。两者不能混。
 */
function menuRect(
  style: React.CSSProperties | undefined,
  vw: number,
  vh: number,
): { top: number; bottom: number; left: number; right: number } {
  if (!style) throw new Error('anchor 不该为 undefined')
  const h = Math.min(214, Number(style.maxHeight ?? 214))
  const w = Math.min(188, MENU_MIN_WIDTH)
  const left = style.left != null ? Number(style.left) : vw - Number(style.right ?? 0) - w
  const right = left + w
  const bottom = style.bottom != null ? vh - Number(style.bottom) : Number(style.top ?? 0) + h
  return { top: bottom - h, bottom, left, right }
}

const inViewport = (r: ReturnType<typeof menuRect>, vw: number, vh: number) =>
  r.top >= 0 && r.bottom <= vh && r.left >= 0 && r.right <= vw

describe('⋯ 菜单定位（menuAnchor）', () => {
  // 两个锚点都用 2026-11-26 在真实应用里 CDP 量到的数值
  const HEADER_BTN = { top: 6, bottom: 34, left: 1048, right: 1076 }
  const SIDEBAR_BTN = { top: 752, bottom: 784, left: 8, right: 155 }
  const VP = { w: 1236, h: 792 }

  it('触发钮取不到时不给样式（调用方此时不渲染菜单）', () => {
    expect(menuAnchor(null, VP.w, VP.h)).toBeUndefined()
    expect(menuAnchor(undefined, VP.w, VP.h)).toBeUndefined()
  })

  it('顶栏 ⋯：向上没有空间，必须改为向下展开', () => {
    const style = menuAnchor(HEADER_BTN, VP.w, VP.h)
    expect(style?.top).toBe(40) // 顶边贴在触发钮下方
    expect(style?.bottom).toBeUndefined() // '不能再给 bottom，否则又挂回窗口外'
    expect(inViewport(menuRect(style, VP.w, VP.h), VP.w, VP.h)).toBe(true)
  })

  it('侧栏 ⋯：上方空间大，保持向上展开（不回归旧行为）', () => {
    const style = menuAnchor(SIDEBAR_BTN, VP.w, VP.h)
    expect(style?.bottom).toBe(46) // 与旧公式 innerHeight - top + 6 = 46 一致
    expect(style?.top).toBeUndefined()
    expect(inViewport(menuRect(style, VP.w, VP.h), VP.w, VP.h)).toBe(true)
  })

  it('两个方向都给出 max-height，判错方向也只会被截断不会跑出窗口', () => {
    expect(menuAnchor(HEADER_BTN, VP.w, VP.h)?.maxHeight).toBe(752)
    expect(menuAnchor(SIDEBAR_BTN, VP.w, VP.h)?.maxHeight).toBe(746)
  })

  it('触发钮贴右缘时改为右对齐，菜单不出右边', () => {
    const near = { top: 6, bottom: 34, left: VP.w - 40, right: VP.w - 12 }
    const style = menuAnchor(near, VP.w, VP.h)
    expect(style?.left).toBeUndefined()
    expect(style?.right).toBe(12)
    expect(inViewport(menuRect(style, VP.w, VP.h), VP.w, VP.h)).toBe(true)
  })

  it('窗口极矮时，贴顶 / 贴底 / 居中的触发钮都夹在视口内', () => {
    const tiny = { w: 400, h: 200 }
    for (const btn of [
      { top: 6, bottom: 34, left: 8, right: 36 },
      { top: 160, bottom: 188, left: 8, right: 36 },
      { top: 90, bottom: 118, left: 8, right: 36 },
    ]) {
      expect(
        inViewport(menuRect(menuAnchor(btn, tiny.w, tiny.h), tiny.w, tiny.h), tiny.w, tiny.h),
      ).toBe(true)
    }
  })
})
