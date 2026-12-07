export interface DelimitedParseOptions {
  /** 不传时自动识别逗号 / 制表符 / 分号 / 竖线 */
  delimiter?: string
  maxRows?: number
  maxColumns?: number
}

export interface DelimitedParseResult {
  rows: string[][]
  delimiter: string
  totalRows: number
  totalColumns: number
  truncated: boolean
}

const CANDIDATES = [',', '\t', ';', '|']

/** 看首行引号外的分隔符数量；CSV 默认逗号，TSV 调用方显式传制表符。 */
export function detectDelimiter(text: string): string {
  const line = text.split(/\r\n|\r|\n/, 1)[0] ?? ''
  const counts = new Map(CANDIDATES.map(d => [d, 0]))
  let inQuotes = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        i++
        continue
      }
      inQuotes = !inQuotes
      continue
    }
    if (!inQuotes && counts.has(ch)) counts.set(ch, (counts.get(ch) ?? 0) + 1)
  }
  let best = ','
  let bestCount = 0
  for (const candidate of CANDIDATES) {
    const count = counts.get(candidate) ?? 0
    if (count > bestCount) {
      best = candidate
      bestCount = count
    }
  }
  return best
}

/**
 * RFC 4180 风格解析：支持引号、双引号转义、字段内换行、CRLF、末尾空列。
 * 解析完整文本后再截断，行/列总数仍真实；渲染上限由调用方控制。
 */
export function parseDelimitedText(
  text: string,
  options: DelimitedParseOptions = {},
): DelimitedParseResult {
  const source = text.replace(/^﻿/, '')
  const delimiter = options.delimiter ?? detectDelimiter(source)
  const maxRows = Math.max(1, options.maxRows ?? 500)
  const maxColumns = Math.max(1, options.maxColumns ?? 200)

  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false
  let afterQuote = false

  const pushRow = () => {
    row.push(field)
    rows.push(row)
    row = []
    field = ''
    afterQuote = false
  }

  for (let i = 0; i < source.length; i++) {
    const ch = source[i]
    if (inQuotes) {
      if (ch === '"') {
        if (source[i + 1] === '"') {
          field += '"'
          i++
        } else {
          inQuotes = false
          afterQuote = true
        }
      } else {
        field += ch
      }
      continue
    }

    if (afterQuote) {
      if (ch === delimiter) {
        row.push(field)
        field = ''
        afterQuote = false
        continue
      }
      if (ch === '\n' || ch === '\r') {
        pushRow()
        if (ch === '\r' && source[i + 1] === '\n') i++
        continue
      }
      // 非标准但常见：闭合引号后有空格，保留它，不吞内容。
      field += ch
      afterQuote = false
      continue
    }

    if (ch === '"' && field.length === 0) {
      inQuotes = true
      continue
    }
    if (ch === delimiter) {
      row.push(field)
      field = ''
      continue
    }
    if (ch === '\n' || ch === '\r') {
      pushRow()
      if (ch === '\r' && source[i + 1] === '\n') i++
      continue
    }
    field += ch
  }

  if (field.length > 0 || row.length > 0 || afterQuote) pushRow()

  const totalRows = rows.length
  const totalColumns = rows.reduce((max, current) => Math.max(max, current.length), 0)
  const truncated = totalRows > maxRows || totalColumns > maxColumns
  return {
    rows: rows.slice(0, maxRows).map(values => values.slice(0, maxColumns)),
    delimiter,
    totalRows,
    totalColumns,
    truncated,
  }
}
