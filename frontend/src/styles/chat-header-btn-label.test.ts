/**
 * 聊天 header 右侧按钮的外观契约（2026-11-18 换壳后）。
 *
 * 背景：旧设计是「设置齿轮 / 外观调色板 / 浏览器」三枚磨砂圆钮 + 自绘 hover
 * 浮层（.chat-header-btn-label），本文件当时用来防止「自定义浮层 + 原生 title
 * 双提示」。换成 assistant-ui 的 Thread header 后，右侧只剩 ⋯ 与 ⤢ 两枚
 * 图标按钮，**没有自绘浮层**，因此原生 title 反而成为唯一提示来源。
 *
 * 所以这里改为钉住新契约（jsdom 不做布局，故按源码/CSS 级断言，与
 * opacity-system.test.ts、turn-meta-status.test.ts 同法）：
 * ① 右侧恰好两枚 .chat-header-btn，且都带 aria-label + title（都走 i18n）；
 * ② ⤢ 用的是右侧面板的文案，不能错用侧栏的（语义串位是最容易犯的复制粘贴错误）；
 * ③ 旧的三枚磨砂按钮与其浮层配方已从 CSS 移除，防止死样式回流；
 * ④ 两个按钮的 label 不能相同 —— 否则 Testing Library 按无障碍名查询时会歧义，
 *    真实用户读到同样的名字也分不清。
 */
import { describe, expect, it } from 'vitest'

const { readFileSync } = (await import('node:' + 'fs')) as {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readFileSync: (p: any, enc: string) => string
}

const read = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8')
const stripComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')

const panelTsx = read('../main-window/chat/ChatPanel.tsx')
const messagesCss = stripComments(read('./chat-messages.css'))
const zh = read('../locales/zh.ts')

/** 取一条顶层规则的声明块（首个匹配），与 opacity-system.test.ts 同法 */
function ruleBody(css: string, selector: string): string {
  const i = css.indexOf(selector + ' {')
  if (i < 0) return ''
  const start = css.indexOf('{', i)
  const end = css.indexOf('}', start)
  return css.slice(start + 1, end)
}

/**
 * header 右组里每枚按钮的**完整** JSX 元素（含子节点）。
 * 只截开标签不够 —— 图标组件名（MoreHorizontal / IconPanelToggle）是子节点，
 * 测试要按图标区分「哪一枚是 ⋯、哪一枚是 ⤢」。
 */
function headerRightButtons(): string[] {
  const start = panelTsx.indexOf('<div className="chat-header-right">')
  expect(start).toBeGreaterThan(-1)
  const region = panelTsx.slice(start, panelTsx.indexOf('{pendingRefine', start))
  const out: string[] = []
  let i = 0
  while ((i = region.indexOf('<button', i)) !== -1) {
    const end = region.indexOf('</button>', i)
    const selfClose = region.indexOf('/>', i)
    // 自闭合按钮没有 </button>，用 '/>' 收尾
    if (end !== -1 && (selfClose === -1 || end < selfClose)) {
      out.push(region.slice(i, end + '</button>'.length))
      i = end + '</button>'.length
    } else {
      out.push(region.slice(i, selfClose + 2))
      i = selfClose + 2
    }
  }
  return out
}

describe('聊天 header 右侧按钮（assistant-ui Thread header 形态）', () => {
  it('右侧恰好两枚 .chat-header-btn，且都同时带 title 与 aria-label', () => {
    const btns = headerRightButtons()
    expect(btns).toHaveLength(2)

    for (const b of btns) {
      expect(b).toContain('chat-header-btn')
      // 无自绘浮层时，原生 title 是唯一提示来源，两个属性都必须有
      expect(b).toContain('title={')
      expect(b).toContain('aria-label={')
      // 允许条件文案：t(railOpen ? 'rail.hidePanel' : 'rail.showPanel')
      expect(b).toMatch(/t\([^)]*'[^']+'[^)]*\)/)
    }
  })

  it('⤢ 用右侧面板的文案，不复用侧栏的（语义串位最容易犯）', () => {
    const btns = headerRightButtons()
    // 面板图标 2026-11-19 起是自绘 16 网格的 IconPanelToggle，且文案随真实
    // 开合状态在 showPanel / hidePanel 之间切换。这里按 IconPanelToggle 匹配。
    const expand = btns.find(b => b.includes('IconPanelToggle')) ?? ''
    expect(expand).toContain("'rail.showPanel'")
    expect(expand).toContain("'rail.hidePanel'")
    expect(expand).not.toContain("'sidebar.expand'")
    expect(expand).not.toContain("'sidebar.collapse'")
  })

  it('两枚按钮的无障碍名不同（同名的按钮会让查询歧义、用户也分不清）', () => {
    const exprs = headerRightButtons()
      .map(b => b.match(/aria-label=\{t\(([^}]+)\)\}/)?.[1] ?? '')
      .filter(Boolean)
    expect(exprs).toHaveLength(2)
    // ⋯ 与右栏开关不能共用一个 key（右栏开关按状态取两个，均属 rail.*）
    expect(exprs[0]).toContain("'chat.more'")
    expect(exprs[1]).toContain("'rail.showPanel'")
    expect(exprs[1]).toContain("'rail.hidePanel'")
    // 所有 key 都必须在中文包里真实存在（不是拼错就静默回退成 key 本身）
    const keys = exprs.join(' ').match(/'[^']+'/g) ?? []
    expect(keys.length).toBeGreaterThanOrEqual(3)
    for (const key of keys) expect(zh).toContain(`${key}:`)
  })

  it('⋯ 是菜单触发器：aria-haspopup="menu" + 有展开态', () => {
    const more = headerRightButtons().find(b => b.includes('MoreHorizontal')) ?? ''
    expect(more).toContain('aria-haspopup="menu"')
    expect(more).toContain('aria-expanded={headerMenuOpen}')
  })

  it('旧的三枚磨砂按钮及其浮层配方已从 CSS 移除（防死样式回流）', () => {
    for (const dead of [
      '.chat-header-settings-btn',
      '.chat-header-appearance-btn',
      '.chat-header-browser-btn',
      '.chat-header-btn-label',
    ]) {
      expect(ruleBody(messagesCss, dead)).toBe('')
    }
  })

  it('.chat-header-btn 本体：静态尺寸 + hover 取 accent 底（aui 的 header icon button）', () => {
    const body = ruleBody(messagesCss, '.chat-header-btn')
    expect(body).not.toBe('')
    expect(body).toMatch(/width:\s*28px/)
    expect(body).toMatch(/height:\s*28px/)
    expect(body).toMatch(/border-radius:\s*var\(--aui-radius|border-radius:\s*8px/)
    // hover 用 aui 的 accent 底，不引旧 token
    const hover = ruleBody(messagesCss, '.chat-header-btn:hover')
    expect(hover).toMatch(/background:\s*var\(--aui-accent\)/)
  })
})
