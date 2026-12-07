/**
 * 面板开关图标的契约（2026-11-19 换 16 网格定稿）。
 *
 * 1) 全站六处开关用**同一个** ui/Icons 的 IconPanelToggle。
 *    不用 lucide 的 panel-* ：那几枚 16px 下箭头只有 2×4px，看不出开合。
 *
 * 2) 几何约束（这是上一版翻车的根因，改成断言**关系**而不是路径字符串）：
 *    - viewBox 16×16，1 单位 = 16px 下的 1px，避免 24→16 的非整数缩放；
 *    - 箭头整块落在宽半区内，与分隔竖线至少留 1.5 单位；
 *    - 箭头宽 ≥ 3.5、高 ≥ 6，16px 下才读得出方向。
 *    旧测试把 `M15 3v18` / `M12 7l5 5-5 5` 写死，等于把「箭头横穿竖线」
 *    钉成了契约，谁修谁红。
 *
 * 3) 方向规则（lucide 官方语义）：
 *      展开 → 箭头指向内容区：左侧板朝右、右侧板朝左
 *      收起 → 箭头指向边框：  左侧板朝左、右侧板朝右
 *    side = 分隔竖线在哪一侧（哪一侧有面板），dir = 箭头朝哪。
 */
import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { IconPanelToggle, type IconPanelDir, type IconPanelSide } from '../ui/Icons'

const { readFileSync } = (await import('node:' + 'fs')) as {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readFileSync: (p: any, enc: string) => string
}

const read = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8')

const chatPanel = read('../main-window/chat/ChatPanel.tsx')
const rightRail = read('../main-window/shell/RightRail.tsx')
const railIcons = read('../main-window/shell/railIcons.tsx')

type Geom = {
  html: string
  rectX: number
  rectSize: number
  dividerX: number
  arrowStartX: number
  arrowApexX: number
  arrowHalfH: number
}

function geom(side: IconPanelSide, dir: IconPanelDir): Geom {
  const html = renderToStaticMarkup(createElement(IconPanelToggle, { side, dir }))
  const rect = html.match(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/)
  expect(rect).not.toBeNull()
  const paths = [...html.matchAll(/<path[^>]*\sd="([^"]+)"/g)].map(m => m[1])
  const divider = paths.find(d => /v\d+$/.test(d))
  const arrow = paths.find(d => d !== divider && /l/.test(d))
  expect(divider, `side=${side} 缺分隔竖线`).toBeTruthy()
  expect(arrow, `side=${side} dir=${dir} 缺箭头`).toBeTruthy()

  const nums = arrow!.match(/-?\d*\.?\d+/g)!.map(Number)
  return {
    html,
    rectX: Number(rect![1]),
    rectSize: Number(rect![3]),
    dividerX: Number(divider!.match(/M([\d.]+)/)![1]),
    arrowStartX: nums[0],
    arrowApexX: nums[2],
    arrowHalfH: Math.abs(nums[3] - nums[1]),
  }
}

describe('IconPanelToggle 几何', () => {
  it('16 网格：viewBox 与圆角方框固定在 16 单位内', () => {
    const g = geom('right', 'left')
    expect(g.html).toContain('viewBox="0 0 16 16"')
    expect(g.html).toMatch(/width="16"/)
    expect(g.html).toMatch(/height="16"/)
    expect(g.rectX).toBe(1.5)
    expect(g.rectSize).toBe(13)
  })

  it.each<[IconPanelSide, IconPanelDir]>([
    ['right', 'left'],
    ['right', 'right'],
    ['left', 'left'],
    ['left', 'right'],
  ])('side=%s dir=%s：箭头整块在宽半区，不碰分隔线', (side, dir) => {
    const g = geom(side, dir)
    const mid = g.rectX + g.rectSize / 2
    const arrowMin = Math.min(g.arrowStartX, g.arrowApexX)
    const arrowMax = Math.max(g.arrowStartX, g.arrowApexX)

    if (side === 'right') {
      // 面板在右：竖线在右半，箭头必须整个在竖线左侧，且留 ≥1.5 单位
      expect(g.dividerX).toBeGreaterThan(mid)
      expect(arrowMax).toBeLessThanOrEqual(g.dividerX - 1.5)
    } else {
      expect(g.dividerX).toBeLessThan(mid)
      expect(arrowMin).toBeGreaterThanOrEqual(g.dividerX + 1.5)
    }
  })

  it.each<[IconPanelSide, IconPanelDir]>([
    ['right', 'left'],
    ['right', 'right'],
    ['left', 'left'],
    ['left', 'right'],
  ])('side=%s dir=%s：箭头够大且尖朝 dir', (side, dir) => {
    const g = geom(side, dir)
    // 宽 ≥3.5、半高 ≥3（总高 ≥6），16px 下才读得出
    expect(Math.abs(g.arrowStartX - g.arrowApexX)).toBeGreaterThanOrEqual(3.5)
    expect(g.arrowHalfH).toBeGreaterThanOrEqual(3)
    // 尖的方向：左侧板展开朝右、收起朝左；右侧板相反
    const pointsRight = g.arrowApexX > g.arrowStartX
    expect(pointsRight).toBe(dir === 'right')
  })
})

describe('开关收敛到同一实现', () => {
  it('ChatPanel 三处：顶栏展开侧栏 / 顶栏右栏开关 / 侧栏收起', () => {
    const uses = chatPanel.match(/<IconPanelToggle[\s\S]*?\/>/g) ?? []
    expect(uses).toHaveLength(3)
    // 顶栏左端：左侧板、朝右（内容往右推）
    expect(uses[0]).toContain('side="left" dir="right"')
    // 顶栏右端：右侧板，方向跟随真实开合状态
    expect(uses[1]).toContain(`side="right" dir={railOpen ? 'right' : 'left'}`)
    // 侧栏顶行：左侧板、朝左（往边框收）
    expect(uses[2]).toContain('side="left" dir="left"')
  })

  it('RightRail 两处：tab 栏收起 / 恢复条展开', () => {
    const uses = rightRail.match(/<IconPanelToggle[\s\S]*?\/>/g) ?? []
    expect(uses).toHaveLength(2)
    expect(uses[0]).toContain('side="right" dir="left"') // 恢复条：打开
    expect(uses[1]).toContain('side="right" dir="right"') // tab 栏：收起
  })

  it('不再有第二套手写面板骨架，也没有与顶栏重叠的恢复浮钮', () => {
    expect(chatPanel).not.toMatch(/<rect x="3\.5" y="4\.5"/)
    expect(chatPanel).not.toContain('icon-mirror')
    // 旧的 fixed 浮钮（accent 底色 + fixed top:10）已删，恢复入口只剩顶栏一枚
    expect(chatPanel).not.toContain('sb-restore')
    expect(railIcons).not.toContain('RailIconRestore')
    expect(railIcons).not.toMatch(/M15 3v18/)
    // lucide 的 panel-* 变体仍不得混入
    expect(chatPanel).not.toMatch(/IconPanel(Left|Right)/)
    expect(rightRail).not.toMatch(/IconPanel(Left|Right)/)
  })
})
