import { describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'
import MarkdownContent from '../main-window/chat/MarkdownContent'

const BODY = ['第一段', '', '最后一段第一行', '最后一段第二行'].join('\n')

/**
 * 尾部节点（状态球 / 打字光标）必须落在**最后一个段落的最后一行 inline 流内**，
 * 与末行文字同行 —— 而不是另起一行挂在正文下方（正文一长就看不到"还在跑"）。
 */
describe('MarkdownContent 尾部节点（tailSlot）', () => {
  it('挂在最后一段的最后一行内，与文字同行', () => {
    const { container } = render(
      <MarkdownContent content={BODY} tailSlot={<span data-testid="tail" />} />,
    )

    const tail = container.querySelector('[data-testid="tail"]')
    expect(tail).not.toBeNull()

    // 必须在某个 .md-line 之内（= 与该行文字同一 inline 流）
    const line = tail?.closest('.md-line')
    expect(line).not.toBeNull()
    // 且是**最后一个** .md-line（跟在末行文字后面）
    const lines = [...container.querySelectorAll('.md-line')]
    expect(lines.length).toBeGreaterThan(1)
    expect(lines[lines.length - 1]).toBe(line)
    // 该行确实有文字（球在文字之后，不是独占一行）
    expect(line?.textContent?.trim().length).toBeGreaterThan(0)
  })

  it('无 tailSlot 时不渲染任何尾部节点', () => {
    const { container } = render(<MarkdownContent content={'纯正文'} />)
    expect(container.querySelector('.markdown-paragraph')?.textContent).toBe('纯正文')
    expect(container.querySelector('[data-testid="tail"]')).toBeNull()
  })
})
