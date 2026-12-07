/**
 * 右侧「终端」面板的**网格与 ANSI 解析**（纯逻辑，不挂 DOM）。
 *
 * 这里钉的是手写 VT 子集的行为：解析错一格，用户看到的输出就是乱的，
 * 而手写解析器没有上游测试可以依赖。
 * 组件层（DOM 渲染、事件订阅、PTY 生命周期）不在此测——那要 mock 一整套
 * Tauri bridge，收益低于成本；见 RailTerminalPanel.tsx 顶部对链路的说明。
 */

import { describe, expect, it } from 'vitest'
import {
  TermGrid,
  approximate256,
  charWidth,
  paletteColor,
  styleKey,
} from '../main-window/shell/panels/termGrid'
import { keyToBytes } from '../main-window/shell/panels/RailTerminalPanel'

/** 把整个屏幕读成文本行数组（右侧空格已由 lineText 裁掉） */
function screen(g: TermGrid): string[] {
  return Array.from({ length: g.rows }, (_, y) => g.lineText(y))
}

describe('TermGrid 基础写入', () => {
  it('按行列放置字符', () => {
    const g = new TermGrid(3, 10)
    g.write('abc')
    expect(screen(g)).toEqual(['abc', '', ''])
    expect(g.cursorX).toBe(3)
    expect(g.cursorY).toBe(0)
  })

  it('CR 归列、LF 换行（不归列）', () => {
    const g = new TermGrid(3, 10)
    g.write('abc\r\nXY')
    expect(screen(g)).toEqual(['abc', 'XY', ''])
  })

  it('写满一行后下一个字符自动折行', () => {
    const g = new TermGrid(3, 4)
    g.write('abcd')
    expect(g.cursorY).toBe(0) // '写满第 4 格时光标还在第 0 行'
    g.write('e')
    expect(screen(g)).toEqual(['abcd', 'e', ''])
  })

  it('退格只移光标不删字（真终端的语义）', () => {
    const g = new TermGrid(2, 10)
    g.write('ab\bc')
    // \b 把光标移到 'b' 上，'c' 覆盖它
    expect(g.lineText(0)).toBe('ac')
  })

  it('Tab 跳到下一个 8 列制表位', () => {
    const g = new TermGrid(2, 20)
    g.write('a\tb')
    expect(g.cursorX).toBe(9)
    expect(g.lineText(0)).toBe('a       b')
  })

  it('C0 控制字符不显示', () => {
    const g = new TermGrid(2, 10)
    g.write('a\x00\x01\x02b')
    expect(g.lineText(0)).toBe('ab')
  })
})

describe('TermGrid 滚动', () => {
  it('底部换行时顶行进滚动缓冲', () => {
    const g = new TermGrid(2, 10)
    g.write('one\ntwo\nthree')
    expect(screen(g)).toEqual(['two', 'three'])
    expect(g.scrollback.length).toBe(1)
    const first = g.scrollback[0]
      .map(c => c.ch)
      .join('')
      .trimEnd()
    expect(first).toBe('one')
  })

  it('滚动缓冲有上限，超了从头丢', () => {
    const g = new TermGrid(1, 20)
    for (let i = 0; i < 2100; i++) g.write(`L${i}\n`)
    expect(g.scrollback.length).toBe(2000)
    const oldest = g.scrollback[0]
      .map(c => c.ch)
      .join('')
      .trimEnd()
    expect(oldest).toBe('L100') // '应保留最新 2000 行'
  })

  it('clear 只清屏幕不动滚动缓冲', () => {
    const g = new TermGrid(2, 10)
    g.write('a\nb\nc')
    g.clear()
    expect(screen(g)).toEqual(['', ''])
    expect(g.scrollback.length).toBeGreaterThan(0)
  })
})

describe('TermGrid SGR 配色', () => {
  it('31 设前景红，0 复位', () => {
    const g = new TermGrid(2, 10)
    g.write('\x1b[31mred\x1b[0mplain')
    const runs = g.lineRuns(0)
    expect(runs[0].style.fg).toBe(1)
    expect(runs[0].text).toBe('red')
    expect(runs[runs.length - 1].style.fg).toBeNull()
  })

  it('38;5;n 与 48;5;n 设 256 色', () => {
    const g = new TermGrid(2, 10)
    g.write('\x1b[38;5;208;48;5;17mX')
    expect(g.cells[0].style.fg).toBe(208)
    expect(g.cells[0].style.bg).toBe(17)
  })

  it('1/2/4/7 与各自的复位码', () => {
    const g = new TermGrid(2, 10)
    g.write('\x1b[1;2;4;7mA\x1b[22mB\x1b[24mC\x1b[27mD')
    expect(g.cells[0].style).toMatchObject({
      bold: true,
      dim: true,
      underline: true,
      inverse: true,
    })
    expect(g.cells[1].style.bold).toBe(false)
    expect(g.cells[1].style.dim).toBe(false)
    expect(g.cells[2].style.underline).toBe(false)
    expect(g.cells[3].style.inverse).toBe(false)
  })

  it('90-97 是亮色（索引 8-15）', () => {
    const g = new TermGrid(2, 10)
    g.write('\x1b[91mX')
    expect(g.cells[0].style.fg).toBe(9)
  })

  it('39/49 只复位前景/背景', () => {
    const g = new TermGrid(2, 10)
    g.write('\x1b[31;42mA\x1b[39mB\x1b[49mC')
    expect(g.cells[0].style).toMatchObject({ fg: 1, bg: 2 })
    expect(g.cells[1].style).toMatchObject({ fg: null, bg: 2 })
    expect(g.cells[2].style).toMatchObject({ fg: null, bg: null })
  })

  it('同样式相邻字符合并成一个 run', () => {
    const g = new TermGrid(2, 20)
    g.write('aaa\x1b[31mbbb\x1b[0mccc')
    const runs = g.lineRuns(0)
    expect(runs.length).toBe(3)
    expect(runs.map(r => r.text)).toEqual(['aaa', 'bbb', 'ccc'])
  })

  it('尾部默认空格不进 run（省 DOM）', () => {
    const g = new TermGrid(2, 40)
    g.write('hi')
    const runs = g.lineRuns(0)
    expect(runs.length).toBe(1)
    expect(runs[0].text).toBe('hi')
  })
})

describe('TermGrid 光标控制', () => {
  it('ESC[H 与 ESC[row;colH 定位', () => {
    const g = new TermGrid(4, 10)
    g.write('\x1b[2;3HX')
    expect(g.cursorY).toBe(1)
    expect(g.cursorX).toBe(3)
    expect(g.lineText(1)).toBe('  X')
  })

  it('ESC[nA/B/C/D 相对移动，不越界', () => {
    const g = new TermGrid(4, 10)
    g.write('\x1b[3;5H\x1b[2A\x1b[1B\x1b[3C\x1b[9D')
    // 第 3 行(0-based 2) → 上 2 行到 0 → 下 1 行到 1；列 4 → +3 = 7 → -9 夹到 0
    expect(g.cursorY).toBe(1)
    expect(g.cursorX).toBe(0)
  })

  it('ESC[K 擦到行尾，ESC[1K 擦到行首（含光标格），ESC[2K 擦整行', () => {
    const g = new TermGrid(2, 8)
    g.write('abcdefgh')
    g.write('\x1b[4G\x1b[K')
    expect(g.lineText(0)).toBe('abc')
    // 模式 1 从行首擦到光标格**本身**（含它），所以整行空
    g.write('\x1b[8G\x1b[1K')
    expect(g.lineText(0)).toBe('')
    // 先回行首再写，再 2K —— 擦的是光标所在行
    g.write('\x1b[1;1Hab\x1b[2K')
    expect(g.lineText(0)).toBe('')
  })

  it('ESC[J 按模式擦屏', () => {
    const g = new TermGrid(3, 6)
    g.write('aaaaaa\nbbbbbb\ncccccc')
    g.write('\x1b[2;3H\x1b[J')
    expect(screen(g)).toEqual(['aaaaaa', 'bb', ''])
    // 模式 1：清光标之前的行 + 本行光标以左。光标停在 (1,2)，故第 1 行全空
    g.write('\x1b[1J')
    expect(screen(g)).toEqual(['', '', ''])
  })

  it('ESC[?25l/h 切光标可见性', () => {
    const g = new TermGrid(2, 6)
    expect(g.cursorVisible).toBe(true)
    g.write('\x1b[?25l')
    expect(g.cursorVisible).toBe(false)
    g.write('\x1b[?25h')
    expect(g.cursorVisible).toBe(true)
  })

  it('ESC[?1h/l 切应用光标键模式', () => {
    const g = new TermGrid(2, 6)
    g.write('\x1b[?1h')
    expect(g.applicationCursorKeys).toBe(true)
    g.write('\x1b[?1l')
    expect(g.applicationCursorKeys).toBe(false)
  })
})

describe('TermGrid 交替屏幕', () => {
  it('?1049h 切到 alt 屏，?1049l 还原主屏', () => {
    const g = new TermGrid(3, 12)
    g.write('main screen')
    g.write('\x1b[?1049h')
    expect(g.lineText(0)).toBe('') // 'alt 屏应是空白'
    g.write('vim here')
    g.write('\x1b[?1049l')
    expect(g.lineText(0)).toBe('main screen')
  })

  it('嵌套的 ?1049h 不会覆盖主屏副本', () => {
    const g = new TermGrid(2, 12)
    g.write('keep me')
    g.write('\x1b[?1049h\x1b[?1049h')
    g.write('overwrite')
    g.write('\x1b[?1049l')
    expect(g.lineText(0)).toBe('keep me')
  })
})

describe('TermGrid 宽字符', () => {
  it('CJK 占两列', () => {
    const g = new TermGrid(2, 10)
    g.write('中文')
    expect(g.cursorX).toBe(4)
    expect(g.lineText(0)).toBe('中文')
  })

  it('窄字符覆盖宽字的后半格时前半格也擦掉', () => {
    const g = new TermGrid(2, 10)
    g.write('中x')
    // 光标现在在第 3 列；用绝对定位把第 2 列（'中' 的续格）写成 'a'
    g.write('\x1b[1;2Ha')
    // '中' 被擦成空格，续格变 'a'，'x' 还在
    expect(g.lineText(0)).toBe(' ax')
  })

  it('窄字符覆盖宽字的前半格时后半格也擦掉', () => {
    const g = new TermGrid(2, 10)
    g.write('中文')
    g.write('\x1b[1;1Hx')
    // 第 1 列写 x，第 2 列（'中' 的续格）被擦成空格；'文' 在第 3 列，不受影响
    expect(g.lineText(0)).toBe('x 文')
  })

  it('charWidth 覆盖 CJK / 组合符 / ASCII', () => {
    expect(charWidth('a'.codePointAt(0)!)).toBe(1)
    expect(charWidth('中'.codePointAt(0)!)).toBe(2)
    expect(charWidth('ア'.codePointAt(0)!)).toBe(2)
    expect(charWidth(0x0301)).toBe(0) // '组合用锐音符不占位'
    expect(charWidth('🎉'.codePointAt(0)!)).toBe(2)
  })
})

describe('TermGrid 其他序列', () => {
  it('OSC 标题整段吃掉', () => {
    const g = new TermGrid(2, 20)
    g.write('\x1b]0;my title\x07visible')
    expect(g.lineText(0)).toBe('visible')
  })

  it('ESC\\ 结尾的 OSC 也吃掉', () => {
    const g = new TermGrid(2, 20)
    g.write('\x1b]2;t\x1b\\ok')
    expect(g.lineText(0)).toBe('ok')
  })

  it('设备状态查询不回包（面板不是真 console）', () => {
    // 若回 DSR，某些程序会一直等；不回它们会超时继续
    const g = new TermGrid(2, 10)
    expect(() => g.write('\x1b[6n\x1b[c')).not.toThrow()
    expect(g.lineText(0)).toBe('')
  })

  it('resize 保留左上角', () => {
    const g = new TermGrid(4, 10)
    g.write('keep\nthis')
    g.resize(2, 6)
    expect(g.rows).toBe(2)
    expect(g.cols).toBe(6)
    expect(g.lineText(0)).toBe('keep')
    expect(g.lineText(1)).toBe('this')
  })

  it('ESC M 反向索引在顶部时下滚', () => {
    const g = new TermGrid(3, 10)
    g.write('a\nb\nc')
    g.write('\x1b[1;1H\x1bM')
    expect(screen(g)).toEqual(['', 'a', 'b'])
  })

  it('插行 / 删行', () => {
    const g = new TermGrid(4, 10)
    g.write('l0\nl1\nl2\nl3')
    g.write('\x1b[2;1H\x1b[L')
    expect(screen(g)).toEqual(['l0', '', 'l1', 'l2'])
    g.write('\x1b[2;1H\x1b[M')
    expect(screen(g)).toEqual(['l0', 'l1', 'l2', ''])
  })
})

describe('调色板工具', () => {
  it('0-15 走 CSS 变量，16+ 是算出来的色值', () => {
    expect(paletteColor(1)).toBe('var(--term-1)')
    expect(paletteColor(15)).toBe('var(--term-15)')
    expect(paletteColor(16)).toBe('rgb(0,0,0)')
    expect(paletteColor(231)).toBe('rgb(255,255,255)')
    expect(paletteColor(232)).toBe('rgb(8,8,8)')
    expect(paletteColor(255)).toBe('rgb(238,238,238)')
  })

  it('approximate256 把真彩色压到最近索引', () => {
    expect(approximate256(255, 0, 0)).toBe(196)
    expect(approximate256(0, 0, 0)).toBe(16)
    expect(approximate256(128, 128, 128)).toBeGreaterThanOrEqual(232)
  })

  it('styleKey 区分每种属性', () => {
    const base = { fg: null, bg: null, bold: false, dim: false, underline: false, inverse: false }
    expect(styleKey(base)).toBe(styleKey({ ...base }))
    expect(styleKey(base)).not.toBe(styleKey({ ...base, bold: true }))
    expect(styleKey({ ...base, fg: 1 })).not.toBe(styleKey({ ...base, fg: 2 }))
  })
})

describe('按键 → 字节序列', () => {
  const no = { ctrl: false, alt: false, appCursor: false }

  it('可打印字符直通', () => {
    expect(keyToBytes('a', no)).toBe('a')
    expect(keyToBytes(' ', no)).toBe(' ')
    expect(keyToBytes('中', no)).toBe('中')
  })

  it('回车 / 退格 / Tab / Esc', () => {
    expect(keyToBytes('Enter', no)).toBe('\r')
    expect(keyToBytes('Backspace', no)).toBe('\x7f')
    expect(keyToBytes('Tab', no)).toBe('\t')
    expect(keyToBytes('Escape', no)).toBe('\x1b')
  })

  it('方向键默认发 CSI 形式', () => {
    expect(keyToBytes('ArrowUp', no)).toBe('\x1b[A')
    expect(keyToBytes('ArrowDown', no)).toBe('\x1b[B')
    expect(keyToBytes('ArrowRight', no)).toBe('\x1b[C')
    expect(keyToBytes('ArrowLeft', no)).toBe('\x1b[D')
  })

  it('应用光标键模式下方向键发 SS3 形式', () => {
    const app = { ...no, appCursor: true }
    expect(keyToBytes('ArrowUp', app)).toBe('\x1bOA')
    expect(keyToBytes('ArrowLeft', app)).toBe('\x1bOD')
  })

  it('Ctrl+字母映射到控制码', () => {
    expect(keyToBytes('c', { ...no, ctrl: true })).toBe('\x03')
    expect(keyToBytes('d', { ...no, ctrl: true })).toBe('\x04')
    expect(keyToBytes('l', { ...no, ctrl: true })).toBe('\x0c')
    expect(keyToBytes('z', { ...no, ctrl: true })).toBe('\x1a')
    expect(keyToBytes('a', { ...no, ctrl: true })).toBe('\x01')
  })

  it('Ctrl+组合键的字节', () => {
    expect(keyToBytes(' ', { ...no, ctrl: true })).toBe('\x00')
    expect(keyToBytes('[', { ...no, ctrl: true })).toBe('\x1b')
    expect(keyToBytes('\\', { ...no, ctrl: true })).toBe('\x1c')
  })

  it('Alt+字符加 ESC 前缀', () => {
    expect(keyToBytes('b', { ...no, alt: true })).toBe('\x1bb')
  })

  it('编辑键的扩展序列', () => {
    expect(keyToBytes('Home', no)).toBe('\x1b[H')
    expect(keyToBytes('End', no)).toBe('\x1b[F')
    expect(keyToBytes('PageUp', no)).toBe('\x1b[5~')
    expect(keyToBytes('PageDown', no)).toBe('\x1b[6~')
    expect(keyToBytes('Delete', no)).toBe('\x1b[3~')
    expect(keyToBytes('Insert', no)).toBe('\x1b[2~')
  })

  it('不认识的键返回 null（前端据此不 preventDefault）', () => {
    expect(keyToBytes('F1', no)).toBeNull()
    expect(keyToBytes('Shift', no)).toBeNull()
    expect(keyToBytes('AudioVolumeUp', no)).toBeNull()
  })
})
