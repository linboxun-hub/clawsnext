/**
 * Markdown 表格：解析与渲染回归。
 *
 * 2026-12-01 大王报障：统计宽表在消息列里每列只有一两个字，数字和中文全部
 * 竖排。根因不只是 CSS 列宽地板，还有 `split('|').filter(Boolean)` 会吞掉空列，
 * 让后续数据错位。这里同时钉解析与 DOM 结构，避免只修外观不修数据。
 */

import { describe, expect, it } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import MarkdownContent from '../main-window/chat/MarkdownContent'
import { parseMarkdownTable, splitTableRow } from '../main-window/chat/markdownTable'

describe('splitTableRow', () => {
  it('保留中间空单元格，只去掉首尾裸边框', () => {
    expect(splitTableRow('| A |  | C |')).toEqual(['A', '', 'C'])
    expect(splitTableRow('A || C')).toEqual(['A', '', 'C'])
  })

  it('转义竖线不是分隔符', () => {
    expect(splitTableRow('| a\\|b | c |')).toEqual(['a|b', 'c'])
  })

  it('反引号代码里的竖线不是分隔符（含多反引号）', () => {
    expect(splitTableRow('| `a|b` | c |')).toEqual(['`a|b`', 'c'])
    expect(splitTableRow('| ``a|`b`` | c |')).toEqual(['``a|`b``', 'c'])
  })

  it('没有首尾边框也能切', () => {
    expect(splitTableRow('a | b | c')).toEqual(['a', 'b', 'c'])
  })
})

describe('parseMarkdownTable', () => {
  it('短行补空列，长行截断，空值保留', () => {
    const model = parseMarkdownTable([
      '| A | B | C |',
      '| --- | --- | --- |',
      '| 1 | 2 |',
      '| 3 |  | 5 | 6 |',
    ])
    expect(model?.rows).toEqual([
      ['1', '2', ''],
      ['3', '', '5'],
    ])
  })

  it('数值列自动识别，显式左对齐优先', () => {
    const model = parseMarkdownTable([
      '| 组别 | 系数 | 显式左 |',
      '| --- | ---: | :--- |',
      '| 处理组 | 1.23 | 1.23 |',
      '| 对照组 | -0.45 | -0.45 |',
    ])
    expect(model?.columns[1]).toMatchObject({ numeric: true, align: 'right', alignExplicit: true })
    expect(model?.columns[2]).toMatchObject({ numeric: true, align: 'left', alignExplicit: true })
  })

  it('括号负数、百分号、显著性星、z=、斜杠/区间都算数值', () => {
    const model = parseMarkdownTable([
      '| A | B | C | D | E | F |',
      '| --- | --- | --- | --- | --- | --- |',
      '| (8.4) | 11.7% | 65** | z=3.56 | 37.8/03 | 7–03/01 |',
      '| (0.5) | 10.0% | 12* | z=1.98 | 20.0/73 | 5/5 |',
    ])
    expect(model?.columns.every(c => c.numeric)).toBe(true)
  })

  it('6 列起标记为宽表', () => {
    const headers = Array.from({ length: 6 }, (_, i) => `C${i}`)
    const model = parseMarkdownTable([
      `| ${headers.join(' | ')} |`,
      `| ${headers.map(() => '---').join(' | ')} |`,
    ])
    expect(model?.wide).toBe(true)
  })

  it('第二行不是分隔行时拒绝解析', () => {
    expect(
      parseMarkdownTable(['| A | B |', '| 不是 | 分隔行 |', '| 1 | 2 |']),
    ).toBeNull()
  })
})

describe('MarkdownContent 表格 DOM', () => {
  it('空列不再被吞：每行单元格数与表头一致', () => {
    const { container } = render(
      <MarkdownContent
        content={'| A | B | C |\n| --- | --- | --- |\n| 1 |  | 3 |\n| 4 | 5 |'}
      />,
    )
    const table = container.querySelector('table')!
    expect(table.querySelectorAll('thead th')).toHaveLength(3)
    const rows = table.querySelectorAll('tbody tr')
    expect(rows).toHaveLength(2)
    expect(rows[0].querySelectorAll('td')).toHaveLength(3)
    expect(rows[0].querySelectorAll('td')[1].textContent).toBe('')
    expect(rows[1].querySelectorAll('td')).toHaveLength(3)
    expect(rows[1].querySelectorAll('td')[2].textContent).toBe('')
  })

  it('宽表有可键盘滚动的 region、粘性表头和首列', () => {
    const headers = Array.from({ length: 7 }, (_, i) => `列${i}`)
    const { container } = render(
      <MarkdownContent
        content={`| ${headers.join(' | ')} |\n| ${headers.map(() => '---').join(' | ')} |\n| ${headers
          .map((_, i) => `值${i}`)
          .join(' | ')} |`}
      />,
    )
    const region = screen.getByRole('region', { name: '数据表格，可横向滚动' })
    expect(region).toHaveAttribute('tabindex', '0')
    expect(region.querySelector('table')).toHaveClass('is-wide')
    expect(container.querySelectorAll('th.is-first')).toHaveLength(1)
    expect(container.querySelectorAll('td.is-first')).toHaveLength(1)
  })

  it('数值列自动右对齐，显式左对齐不被覆盖', () => {
    const { container } = render(
      <MarkdownContent
        content={
          '| 自动数值 | 显式左 |\n| --- | :--- |\n| 1.23 | 1.23 |\n| -0.45 | -0.45 |'
        }
      />,
    )
    const ths = container.querySelectorAll('th')
    const tds = container.querySelectorAll('tbody tr:first-child td')
    expect(ths[0]).toHaveAttribute('data-align', 'right')
    expect(tds[0]).toHaveAttribute('data-align', 'right')
    expect(ths[1]).toHaveAttribute('data-align', 'left')
    expect(tds[1]).toHaveAttribute('data-align', 'left')
  })

  it('表头也走行内 Markdown（加粗/代码不被当源码）', () => {
    const { container } = render(
      <MarkdownContent content={'| **系数** | `p` |\n| --- | --- |\n| 1 | 0.02 |'} />,
    )
    const table = container.querySelector('table')!
    expect(within(table as HTMLElement).getByText('系数').tagName).toBe('STRONG')
    expect(within(table as HTMLElement).getByText('p').tagName).toBe('CODE')
  })
})
