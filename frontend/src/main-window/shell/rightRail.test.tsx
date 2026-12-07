/**
 * 右侧 Tab 面板壳的回归测试：注册表契约 + 三态渲染 + 命令式通道 + Tab 交互。
 *
 * 重点守住的契约（未来接真实面板时最容易踩的几种破法）：
 *  1. getRailPanels 在注册表未变更时返回**稳定引用**（否则 useSyncExternalStore 死循环）；
 *  2. 同 id 覆盖、注销幂等（HMR / StrictMode 重复注册不堆按钮）；
 *  3. RightRail 三态互斥：面板 → 恢复条 → 面板（Escape / 收起键 / 恢复钮）；
 *  4. localStorage 里残留的失效 activeId 不会让面板进入空态（回落 home）；
 *  5. openRailPanel / closeRailPanel / toggleRailPanel 能驱动组件，未知 id 被忽略；
 *  6. 拖拽调宽 clamp 到 360–560、pointerup 后监听幂等（不会叠加）；
 *  7. 全屏 = width:100% 且不渲染拖拽手柄；Tab 关闭 / + 号回到起始页；
 *  8. 起始页搜索框真能过滤 5 条快捷入口。
 */
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  closeRailPanel,
  getRailPanels,
  openRailPanel,
  registerRailPanel,
  toggleRailPanel,
  useRailPanels,
  type RailPanelDef,
} from './railRegistry'
import { RightRail } from './RightRail'

const LS_KEY = 'clawsnext_right_panel_state'
const MIN_WIDTH = 360
const MAX_WIDTH = 560
const DEFAULT_WIDTH = 460

function def(id: string, order?: number): RailPanelDef {
  return {
    id,
    label: id,
    icon: null,
    order,
    render: () => <div data-testid={`body-${id}`}>{id}</div>,
  }
}

/** 当前面板节点（收起态为 null） */
function panelEl(): HTMLElement | null {
  return document.querySelector('.rail-panel')
}

/** 面板体文本（面板未渲染时为空串） */
function bodyText(): string {
  return document.querySelector('.rail-body')?.textContent ?? ''
}

function persisted(): Record<string, unknown> | null {
  const raw = localStorage.getItem(LS_KEY)
  return raw ? JSON.parse(raw) : null
}

/**
 * 渲染并展开面板。
 *
 * 2026-11-18 换壳：右栏默认收起（主界面是 assistant-ui 的双栏），
 * 因此凡是要看面板本体的用例都得先把它拉出来 —— 用命令式通道打开
 * 'home'，等价于用户点 header 右端那枚 ⤢。
 */
function renderRail(): ReturnType<typeof render> {
  const view = render(<RightRail />)
  act(() => openRailPanel('home'))
  return view
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('railRegistry', () => {
  const disposers: Array<() => void> = []
  const reg = (d: RailPanelDef) => {
    const dispose = registerRailPanel(d)
    disposers.push(dispose)
    return dispose
  }

  afterEach(() => {
    while (disposers.length) disposers.pop()!()
  })

  it('getRailPanels 未变更时返回同一引用（getSnapshot 稳定性）', () => {
    reg(def('a'))
    const first = getRailPanels()
    expect(getRailPanels()).toBe(first)
  })

  it('按 order 排序，缺省 order 排在显式 order 之后且保持注册顺序', () => {
    reg(def('loose-1'))
    reg(def('b', 1))
    reg(def('a', 0))
    reg(def('loose-2'))
    expect(getRailPanels().map(p => p.id)).toEqual(['a', 'b', 'loose-1', 'loose-2'])
  })

  it('同 id 覆盖：不产生重复条目', () => {
    reg(def('dup', 0))
    reg({ ...def('dup', 0), label: 'second' })
    const hits = getRailPanels().filter(p => p.id === 'dup')
    expect(hits).toHaveLength(1)
    expect(hits[0].label).toBe('second')
  })

  it('注销幂等，且旧定义的 dispose 不会误删同 id 的新定义', () => {
    const oldDispose = reg(def('x', 0))
    const newDispose = reg({ ...def('x', 0), label: 'new' })

    oldDispose()
    expect(getRailPanels().some(p => p.id === 'x')).toBe(true)

    newDispose()
    newDispose()
    expect(getRailPanels().some(p => p.id === 'x')).toBe(false)
  })

  it('useRailPanels 订阅注册表变更并返回稳定引用', () => {
    const { result, rerender } = renderHook(() => useRailPanels())
    const before = result.current
    rerender()
    expect(result.current).toBe(before)

    let dispose!: () => void
    act(() => {
      dispose = reg(def('hook-panel', 0))
    })
    expect(result.current.map(p => p.id)).toContain('hook-panel')

    act(() => dispose())
    expect(result.current.map(p => p.id)).not.toContain('hook-panel')
  })
})

describe('RightRail', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  // ── ⓪ 默认态：收起（换壳后右栏不做常驻第三列）──
  it('默认收起：首次挂载只有恢复条，不渲染面板', () => {
    render(<RightRail />)
    expect(panelEl()).toBeNull()
    expect(document.querySelector('.rail-restore')).not.toBeNull()
    expect(persisted()?.open).toBe(false)
  })

  // ── ① 三态互斥（语义保留：面板 ↔ 恢复条 只有一态可见）──
  it('三态互斥：面板 → Escape / 收起键 / 恢复钮 三种路径都能回到恢复条并再展开', () => {
    renderRail()

    // 首次打开：默认 home tab，Tab 栏 + 面板体都在，恢复条不在
    expect(panelEl()).not.toBeNull()
    expect(document.querySelector('.rail-tabs')).not.toBeNull()
    expect(document.querySelector('.rail-restore')).toBeNull()
    expect(document.querySelector('.rail-home')).not.toBeNull()

    // 经命令式通道打开「终端」（tab 是按需打开的，起始只有 home）
    act(() => openRailPanel('terminal'))
    expect(screen.getByRole('tab', { name: '终端' })).toHaveAttribute('aria-selected', 'true')
    // 面板体：终端已从占位毕业，不再渲染「终端」两个字的空态标题。
    // 改认它独有的两件东西——顶栏的「重启」钮与底部输入提示。
    expect(screen.getByRole('button', { name: '重启' })).toBeInTheDocument()
    expect(bodyText()).toContain('Ctrl+C')

    // Escape 收起 → 恢复条
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(panelEl()).toBeNull()
    const restore = document.querySelector('.rail-restore')
    expect(restore).not.toBeNull()
    expect(restore?.getAttribute('aria-label')).toBe('显示面板')

    // 恢复钮 → 回到上次的 tab
    fireEvent.click(screen.getByRole('button', { name: '显示面板' }))
    expect(panelEl()).not.toBeNull()
    expect(screen.getByRole('tab', { name: '终端' })).toHaveAttribute('aria-selected', 'true')

    // 右上「收起」→ 恢复条（复位全屏）
    fireEvent.click(screen.getByRole('button', { name: '收起右侧面板' }))
    expect(panelEl()).toBeNull()
    expect(document.querySelector('.rail-restore')).not.toBeNull()
  })

  // ── ② 状态持久化（新 schema，重挂载恢复 activeId）──
  it('状态持久化：写入 clawsnext_right_panel_state，重挂载后恢复 activeId', () => {
    const { unmount } = render(<RightRail />)

    act(() => openRailPanel('terminal'))
    expect(persisted()).toEqual({
      activeId: 'terminal',
      open: true,
      fullscreen: false,
      width: DEFAULT_WIDTH,
      // 默认带 home + tree + tokens（后两个携带实时数据，改造前是常驻列）；
      // terminal 是本次打开的
      opened: ['home', 'tree', 'tokens', 'terminal'],
    })

    unmount()
    render(<RightRail />)
    expect(screen.getByRole('tab', { name: '终端' })).toHaveAttribute('aria-selected', 'true')
  })

  it('收起态也会持久化（open:false），重挂载后保持收起', () => {
    const { unmount } = renderRail()
    fireEvent.click(screen.getByRole('button', { name: '收起右侧面板' }))
    expect(persisted()?.open).toBe(false)

    unmount()
    render(<RightRail />)
    expect(panelEl()).toBeNull()
    expect(document.querySelector('.rail-restore')).not.toBeNull()
  })

  // ── ③ 失效 activeId 回落 home（不进入空态） ──
  it('失效的 activeId 不会让面板进入空态（回落 home 并回写持久化）', () => {
    localStorage.setItem(
      LS_KEY,
      JSON.stringify({ activeId: 'gone-panel', open: true, fullscreen: false, width: 460 }),
    )
    render(<RightRail />)

    // 面板仍然渲染，且落在 home（不是空 body）
    expect(panelEl()).not.toBeNull()
    expect(document.querySelector('.rail-home')).not.toBeNull()
    expect(document.querySelector('.rail-body')?.textContent).toBeTruthy()
    expect(persisted()?.activeId).toBe('home')
  })

  it('width 脏值被 clamp 到 360–560；旧 key 被忽略（默认 home）', () => {
    localStorage.setItem(
      LS_KEY,
      JSON.stringify({ activeId: 'home', open: true, fullscreen: false, width: 9999 }),
    )
    render(<RightRail />)
    expect((panelEl() as HTMLElement).style.width).toBe(`${MAX_WIDTH}px`)

    cleanup()
    localStorage.clear()
    // 旧 key 里写着 terminal，但新代码不读它 → 仍是 home
    localStorage.setItem(
      'clawsnext_rail_state',
      JSON.stringify({ activeId: 'terminal', hidden: false }),
    )
    renderRail()
    expect(screen.getByRole('tab', { name: '起始页' })).toHaveAttribute('aria-selected', 'true')
  })

  // ── ④ 命令式通道（语义保留，适配「已打开 = 收起」新解释）──
  it('命令式通道：open / toggle / close 驱动组件，未知 id 被忽略', () => {
    render(<RightRail />)

    // 打开非 home tab
    act(() => openRailPanel('files'))
    expect(screen.getByRole('tree', { name: '文件' })).toBeInTheDocument()

    // 已是该 tab 且面板打开 → toggle = 收起（与点击激活 tab 同义）
    act(() => toggleRailPanel('files'))
    expect(panelEl()).toBeNull()

    // 收起态 toggle → 展开并切到该 tab（不是 home）
    act(() => toggleRailPanel('files'))
    expect(panelEl()).not.toBeNull()
    expect(screen.getByRole('tab', { name: '文件' })).toHaveAttribute('aria-selected', 'true')

    act(() => closeRailPanel())
    expect(panelEl()).toBeNull()

    // 未知 id：保持收起，不产生空态
    act(() => openRailPanel('does-not-exist'))
    expect(panelEl()).toBeNull()
    expect(document.querySelector('.rail-restore')).not.toBeNull()
  })

  // ── ⑤ 拖拽：clamp + pointerup 移除监听 ──
  it('拖拽调宽：向左拉 clamp 360、向右拉 clamp 560，pointerup 后移动不再改宽', () => {
    renderRail()
    const panel = panelEl() as HTMLElement
    expect(panel.style.width).toBe(`${DEFAULT_WIDTH}px`)

    const handle = document.querySelector('.rail-resize') as HTMLElement
    expect(handle).not.toBeNull()

    // 起始 460 @ x=900；拖到 x=1200 → 460 - 300 = 160 → clamp 360
    fireEvent.pointerDown(handle, { clientX: 900 })
    expect(panel.classList.contains('is-resizing')).toBe(true)
    fireEvent.pointerMove(window, { clientX: 1200 })
    expect(panel.style.width).toBe(`${MIN_WIDTH}px`)

    // 拖到 x=700 → 460 + 200 = 660 → clamp 560
    fireEvent.pointerMove(window, { clientX: 700 })
    expect(panel.style.width).toBe(`${MAX_WIDTH}px`)

    fireEvent.pointerUp(window)
    expect(panel.classList.contains('is-resizing')).toBe(false)

    // pointerup 已移除监听：再移动不会改宽
    fireEvent.pointerMove(window, { clientX: 100 })
    expect(panel.style.width).toBe(`${MAX_WIDTH}px`)
    expect(persisted()?.width).toBe(MAX_WIDTH)
  })

  // ── ⑥ 全屏 ──
  it('全屏：占满行内剩余宽度且不渲染拖拽手柄；退出后回到记忆宽度', () => {
    renderRail()
    const panel = panelEl() as HTMLElement

    fireEvent.click(screen.getByRole('button', { name: '全屏显示' }))
    // 全屏靠 .is-fullscreen 的 flex 吃掉剩余宽度，不写死 100%（否则多出左侧栏的 260px 被裁到屏幕外）
    expect(panel.classList.contains('is-fullscreen')).toBe(true)
    expect(panel.style.width).toBe('')
    expect(document.querySelector('.rail-resize')).toBeNull()
    expect(persisted()?.fullscreen).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: '退出全屏' }))
    expect(panel.classList.contains('is-fullscreen')).toBe(false)
    expect(panel.style.width).toBe(`${DEFAULT_WIDTH}px`)
    expect(document.querySelector('.rail-resize')).not.toBeNull()
    expect(persisted()?.fullscreen).toBe(false)
  })

  // ── ⑦ Tab 关闭 / + 号 ──
  it('Tab 关闭：× 关闭并移除该 tab，关的是激活 tab 时回到 home；+ 号也回到 home', () => {
    renderRail()

    // 打开「变更」并关闭它（tab 按需打开：先经命令式通道把它拉进 tab 栏）
    act(() => openRailPanel('changes'))
    expect(screen.getByRole('tab', { name: '变更' })).toHaveAttribute('aria-selected', 'true')
    const changesTab = screen.getByRole('tab', { name: '变更' }).closest('.rail-tab') as HTMLElement
    fireEvent.click(changesTab.querySelector('.rail-tab-close') as HTMLElement)

    expect(screen.queryByRole('tab', { name: '变更' })).toBeNull()
    expect(screen.getByRole('tab', { name: '起始页' })).toHaveAttribute('aria-selected', 'true')

    // 再次经命令式通道打开会恢复该 tab
    act(() => openRailPanel('changes'))
    expect(screen.getByRole('tab', { name: '变更' })).toHaveAttribute('aria-selected', 'true')

    // + 号回到起始页
    fireEvent.click(screen.getByRole('button', { name: '新建标签页' }))
    expect(screen.getByRole('tab', { name: '起始页' })).toHaveAttribute('aria-selected', 'true')
  })

  // ── ⑧ 起始页搜索过滤 ──
  it('起始页搜索：按标题/说明过滤，大小写不敏感，无匹配显示提示', () => {
    renderRail()

    const input = screen.getByRole('textbox', { name: '搜索标签、文件、插件、子代理…' })
    expect(document.querySelectorAll('.rail-home-row')).toHaveLength(5)

    fireEvent.change(input, { target: { value: '终端' } })
    expect(document.querySelectorAll('.rail-home-row')).toHaveLength(1)
    expect(document.querySelector('.rail-home-row')?.textContent).toContain('终端')

    // 说明文字命中（'git' 只出现在「变更」的说明里）
    fireEvent.change(input, { target: { value: 'GIT' } })
    expect(document.querySelectorAll('.rail-home-row')).toHaveLength(1)
    expect(document.querySelector('.rail-home-row')?.textContent).toContain('变更')

    fireEvent.change(input, { target: { value: 'zzz-no-hit' } })
    expect(document.querySelectorAll('.rail-home-row')).toHaveLength(0)
    expect(document.querySelector('.rail-home-none')?.textContent).toBe('没有匹配的入口')
  })

  it('起始页快捷入口点击 = openRailPanel 到对应 tab', () => {
    renderRail()
    const row = Array.from(document.querySelectorAll('.rail-home-row')).find(el =>
      el.textContent?.includes('文件'),
    ) as HTMLElement
    fireEvent.click(row)
    expect(screen.getByRole('tab', { name: '文件' })).toHaveAttribute('aria-selected', 'true')
  })
})
