import { describe, expect, it } from 'vitest'
import { renderToString } from 'react-dom/server'
import MarkdownContent from '../main-window/chat/MarkdownContent'

/**
 * v43 答复排版：独占一行的整行加粗 = 小节标题（.markdown-rh）。
 * 编号单独着色；整行加粗但以句号结尾的按强调句处理，不当标题。
 */
describe('MarkdownContent 小节标题（v43 答复排版）', () => {
  it('整行加粗 → .markdown-rh，星号被吃掉', () => {
    const html = renderToString(<MarkdownContent content={'**结论：两件事叠在一起**\n\n正文。'} />)
    expect(html).toContain('markdown-rh')
    expect(html).toContain('结论：两件事叠在一起')
    expect(html).not.toContain('**')
  })

  it('数字编号拆成 .n 与标题文本', () => {
    const html = renderToString(
      <MarkdownContent content={'**2. 运行时和缓存也在 C 盘**\n\n正文。'} />,
    )
    expect(html).toContain('markdown-rh')
    expect(html).toMatch(/markdown-rh[^>]*><span class="n">2\.<\/span>/)
    expect(html).toContain('运行时和缓存也在 C 盘')
  })

  it('标题下一行紧贴正文也能渲染（无空行）', () => {
    const html = renderToString(
      <MarkdownContent content={'**3. 这台机器的链路**\n服务用的是 venv。'} />,
    )
    expect(html).toContain('markdown-rh')
    expect(html).toContain('服务用的是 venv。')
  })

  it('以句号结尾的整行加粗不是标题，保留为强调句', () => {
    const html = renderToString(<MarkdownContent content={'**不要这样做。**'} />)
    expect(html).not.toContain('markdown-rh')
    expect(html).toContain('<strong>')
  })

  it('普通正文里的行内加粗仍是 <strong>', () => {
    const html = renderToString(<MarkdownContent content={'这是 **重点** 内容'} />)
    expect(html).not.toContain('markdown-rh')
    expect(html).toContain('<strong>重点</strong>')
  })

  it('跨软换行的成对星号合并成一行加粗（列表项内）', () => {
    const html = renderToString(
      <MarkdownContent content={'1. **因我强杀实例，导致配置\n与外观丢失**\n2. 第二点'} />,
    )
    expect(html).toContain('<strong>因我强杀实例，导致配置 与外观丢失</strong>')
    expect(html).not.toContain('**')
    expect(html).toContain('第二点')
  })
})
