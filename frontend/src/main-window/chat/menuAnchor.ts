/**
 * menuAnchor.ts — ⋯ 菜单的 fixed 定位计算。
 *
 * 单独成文件是为了可测：它在 ChatPanel 里原本是个闭包箭头函数，测试只能把源码
 * 读成字符串做断言，量不到几何——而 2026-11-26 的 bug 恰恰只有几何能发现
 * （见 ./header-menu-anchor.test.ts：菜单整块渲染在窗口外，aria-expanded 却翻了）。
 *
 * 两个调用方：顶栏 ⋯（触发钮贴窗口上沿）与侧栏 ⋯（触发钮贴窗口下沿）。
 * 同一套公式必须同时伺候这两个极端，所以方向必须是算出来的，不能写死。
 */

/** 菜单最小宽度（与 .sb-menu 的 min-width 一致），用于右侧对齐判定 */
export const MENU_MIN_WIDTH = 160

/** 菜单与触发钮之间的间隙 */
const GAP = 6

/** 触发钮在视口里的矩形（getBoundingClientRect 的四个字段就够了） */
export interface AnchorRect {
  top: number
  bottom: number
  left: number
  right: number
}

/**
 * 算菜单的内联定位样式。
 *
 * 规则：
 *   ① 左右——左对齐触发钮；右侧放不下（`left + 最小宽 > 视口宽 - 8`）则改为
 *      右对齐视口。顶栏那枚在 x=1048、视口 1236，左对齐刚好贴边；
 *      窗口再窄就会溢出，那时走右对齐。
 *   ② 上下——**哪边剩余空间大往哪边展开**，并把 `max-height` 设成那一侧的实际
 *      空间。这是本函数存在的理由：旧实现永远向上展开（`bottom = innerHeight - top + 6`），
 *      顶栏触发钮 y=6 上方剩 0px，菜单整块挂到窗口外（实测 rect.top = -214）。
 *      有了 max-height，即使方向判错也只是被截断，不会跑出视口。
 *
 * @param el    触发钮；null / 未挂载时返回 undefined（调用方此时不渲染菜单）
 * @param vw    视口宽（window.innerWidth）
 * @param vh    视口高（window.innerHeight）
 */
export function menuAnchor(
  el: AnchorRect | null | undefined,
  vw: number,
  vh: number,
): React.CSSProperties | undefined {
  const r = el
  if (!r) return undefined
  const above = Math.max(0, r.top - GAP)
  const below = Math.max(0, vh - r.bottom - GAP)
  const style: React.CSSProperties = {}
  if (r.left + MENU_MIN_WIDTH <= vw - 8) {
    style.left = Math.max(8, r.left)
  } else {
    style.right = Math.max(8, vw - r.right)
  }
  if (below >= above) {
    style.top = r.bottom + GAP
    style.maxHeight = below
  } else {
    style.bottom = vh - above
    style.maxHeight = above
  }
  return style
}
