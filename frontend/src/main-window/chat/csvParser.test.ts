import { describe, expect, it } from 'vitest'
import { detectDelimiter, parseDelimitedText } from './csvParser'

describe('parseDelimitedText', () => {
  it('支持引号内逗号、双引号转义、字段内换行和末尾空列', () => {
    const result = parseDelimitedText(
      'name,note,empty\r\nAlice,"hello, ""world""\nnext",\r\nBob,ok,\r\n',
    )
    expect(result.delimiter).toBe(',')
    expect(result.totalRows).toBe(3)
    expect(result.totalColumns).toBe(3)
    expect(result.rows[1]).toEqual(['Alice', 'hello, "world"\nnext', ''])
    expect(result.rows[2]).toEqual(['Bob', 'ok', ''])
  })

  it('自动识别分号与制表符', () => {
    expect(detectDelimiter('a;b;c\n1;2;3')).toBe(';')
    expect(detectDelimiter('a\tb\tc\n1\t2\t3')).toBe('\t')
    expect(parseDelimitedText('a\tb\n1\t2', { delimiter: '\t' }).rows).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ])
  })

  it('截断渲染行列但保留真实总数', () => {
    const result = parseDelimitedText('a,b,c\n1,2,3\n4,5,6', { maxRows: 2, maxColumns: 2 })
    expect(result.rows).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ])
    expect(result.totalRows).toBe(3)
    expect(result.totalColumns).toBe(3)
    expect(result.truncated).toBe(true)
  })

  it('空文件与单个空字段不丢行', () => {
    expect(parseDelimitedText('').totalRows).toBe(0)
    expect(parseDelimitedText('""').rows).toEqual([['']])
  })
})
