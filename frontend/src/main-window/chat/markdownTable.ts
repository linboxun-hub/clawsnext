/**
 * Markdown 表格解析。
 *
 * 桌面端 MarkdownContent 的表格渲染器用它先把源码行变成列模型。
 * 单独成文件是为了钉住两个曾经把数据弄坏的边界：
 *   1. 空单元格必须保留。老的 `split('|').filter(Boolean)` 会把中间的空列删掉，
 *      后面的数据整体左移——统计表里「无控制」那一列为空时尤其明显。
 *   2. `\|` 与反引号代码里的 `|` 不是分隔符。简单 split 会把一个单元格拆成两列。
 *
 * 这里只负责解析，不碰 DOM / CSS。
 */

export type TableAlignment = 'left' | 'center' | 'right'

export interface MarkdownTableColumn {
  header: string
  align: TableAlignment
  /** 分隔行显式写了对齐（:--- / :---: / ---:）；显式对齐优先于数值列自动右对齐 */
  alignExplicit: boolean
  /** 该列非空单元格多数像数值（含 37.8、37.8%、(8.4)、z=3.56、*** 等） */
  numeric: boolean
}

export interface MarkdownTableModel {
  columns: MarkdownTableColumn[]
  rows: string[][]
  /** 列多到在消息列里必然横向滚动：启用粘性表头/首列与键盘滚动 */
  wide: boolean
}

/** 数值单元格：支持负数、百分号、括号负数、显著性星、z/t/p 前缀，以及
 *  `37.8/03` / `5/5` / `7–03/01` 这类统计表常见的斜杠与区间写法。 */
const NUMBER = '[+\\-−]?(?:\\d+(?:\\.\\d+)?|\\.\\d+)'
const SUFFIX = '(?:\\s*(?:%|\\*{1,3}|†{1,2}|‡{1,2}))?'
const NUMERIC_CORE = `${NUMBER}${SUFFIX}(?:\\s*[/–—~-]\\s*${NUMBER}${SUFFIX})*`
const NUMERIC_CELL = new RegExp(
  `^(?:\\(${NUMERIC_CORE}\\)|(?:z|t|p|f)\\s*=\\s*${NUMERIC_CORE}|${NUMERIC_CORE})$`,
  'i',
)

function looksNumeric(text: string): boolean {
  return NUMERIC_CELL.test(text.trim())
}

/**
 * 按 GFM 表格规则切一行。
 *
 * - 行首/行尾的裸 `|` 是边框，不是空单元格；
 * - 中间的连续 `||` 产生空单元格，必须保留；
 * - `\|` 是字面量竖线；
 * - 反引号代码跨度里的 `|` 是字面量竖线（支持单反引号与多反引号跨度）。
 */
export function splitTableRow(line: string): string[] {
  const cells: string[] = []
  let current = ''
  let codeMarker = 0

  for (let i = 0; i < line.length; i++) {
    const ch = line[i]

    if (ch === '\\' && line[i + 1] === '|') {
      current += '|'
      i++
      continue
    }

    if (ch === '`') {
      let end = i + 1
      while (line[end] === '`') end++
      const run = end - i
      if (codeMarker === 0) codeMarker = run
      else if (codeMarker === run) codeMarker = 0
      current += line.slice(i, end)
      i = end - 1
      continue
    }

    if (ch === '|' && codeMarker === 0) {
      cells.push(current)
      current = ''
      continue
    }

    current += ch
  }
  cells.push(current)

  // 只去掉裸边框留下的首尾空单元；中间的空单元一个都不能丢。
  if (cells.length > 1 && cells[0].trim() === '' && line.trimStart().startsWith('|')) {
    cells.shift()
  }
  if (
    cells.length > 1 &&
    cells[cells.length - 1].trim() === '' &&
    line.trimEnd().endsWith('|')
  ) {
    cells.pop()
  }

  return cells.map(cell => cell.trim())
}

function alignmentOf(separatorCell: string): TableAlignment {
  const cell = separatorCell.trim()
  const left = cell.startsWith(':')
  const right = cell.endsWith(':')
  if (left && right) return 'center'
  if (right) return 'right'
  return 'left'
}

/**
 * 解析完整表格行（首行表头、第二行分隔、其余数据行）。
 *
 * 列数以表头为准：短行补空列，超出的截掉（与 GFM 一致）。
 * 返回值里的 rows 每行都与 columns 等长，渲染层不再需要猜空格对应哪一列。
 */
export function parseMarkdownTable(lines: string[]): MarkdownTableModel | null {
  if (lines.length < 2) return null
  const headers = splitTableRow(lines[0])
  if (headers.length === 0) return null

  const separators = splitTableRow(lines[1])
  // 第二行必须是 |---|:---: 形式；只接受短横线，避免把正文误判成表格。
  if (separators.length === 0 || separators.some(cell => !/^:?-+:?$/.test(cell.trim()))) {
    return null
  }

  const rows = lines
    .slice(2)
    .filter(line => line.includes('|'))
    .map(line => {
      const cells = splitTableRow(line)
      return headers.map((_, i) => cells[i] ?? '')
    })

  const columns = headers.map((header, i) => {
    const nonEmpty = rows.map(row => row[i].trim()).filter(Boolean)
    const numericVotes = nonEmpty.filter(looksNumeric).length
    const separator = (separators[i] ?? '').trim()
    return {
      header,
      align: alignmentOf(separator),
      alignExplicit: separator.startsWith(':') || separator.endsWith(':'),
      // 至少两个非空样本才自动判数值列；单行表不猜，按 Markdown 的对齐来。
      numeric: nonEmpty.length >= 2 && numericVotes / nonEmpty.length >= 0.7,
    }
  })

  return {
    columns,
    rows,
    // 6 列起在 860px 消息列里就需要滚动；粘性首列让行标签不丢失。
    wide: columns.length >= 6,
  }
}
