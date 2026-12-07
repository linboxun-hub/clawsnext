/**
 * termGrid.ts — 右侧「终端」面板的**字符网格 + ANSI 解析器**。
 *
 * ## 为什么自己写，不引 xterm.js
 *
 * 理想方案是 `xterm`（npm），但装不上：本机 npm 无网络（实测 `npm view xterm`
 * 走 proxy 失败），而 xterm.js 是 200KB+ 的二进制耦合（wasm/二进制加载器 +
 * 一整套 addon 体系）。为一个窄栏面板引它不划算。
 *
 * 所以这里手写一个**够用的子集**：固定 rows×cols 网格 + 滚动缓冲 + CSI 子集。
 * 覆盖 `cargo build` / `git log` / `ls` / `npm run dev` 这类命令输出，
 * 以及 shell 行编辑（PSReadLine / conhost）用到的光标移动与删行。
 * 已知边界：全屏 TUI（vim / htop）能跑但渲染不完美——它们依赖更完整的
 * DEC 私有模式与滚动区语义。面板顶部有「在系统终端打开」的一键出口。
 *
 * ## 设计取舍
 *
 * - **纯逻辑，零 DOM**：解析结果是一个 `TermCell[]` 网格，测试直接断言格子内容，
 *   不用挂 jsdom。DOM 渲染在 RailTerminalPanel.tsx 里做（按行 diff，脏行才重建）。
 * - **滚动缓冲存整行 cell**：颜色不丢。上限 2000 行（`SCROLLBACK_LIMIT`），
 *   超了从头丢——`cargo build` 刷屏时用户看的是最新那段。
 * - **交替屏幕（alt screen）**：`?1049h/l` 整块切换。没有它，vim 一进来就把
 *   主屏幕涂花，退出后留在面板里的是乱码。
 * - **宽字符（CJK）**：占 2 列，前格存字符、后格存空串作续格。反向覆盖时
 *   两侧一起清，不会留下半边汉字。
 */

/** 单格样式。fg/bg 为 xterm 256 色索引，null = 用终端默认色。 */
export interface TermStyle {
  fg: number | null
  bg: number | null
  bold: boolean
  dim: boolean
  underline: boolean
  inverse: boolean
}

export interface TermCell {
  ch: string
  style: TermStyle
}

/** 滚动缓冲行数上限。 */
export const SCROLLBACK_LIMIT = 2000

/** 默认列数：面板默认宽 460 - 40px tab 栏 ≈ 420px，12px 等宽约 7.2px/字 → ~58 列 */
export const DEFAULT_COLS = 60
export const DEFAULT_ROWS = 24

function blankStyle(): TermStyle {
  return { fg: null, bg: null, bold: false, dim: false, underline: false, inverse: false }
}

function blankCell(): TermCell {
  return { ch: ' ', style: blankStyle() }
}

/** 完全没上过样式的格子（渲染层据此把尾部空格裁掉） */
function isBlankStyle(s: TermStyle): boolean {
  return styleKey(s) === styleKey(blankStyle())
}

/**
 * 样式打包成一个整数，供渲染层做「这一行有没有变」的快速比较。
 * bit 0-7 = fg+1，bit 8-15 = bg+1，bit 16-19 = bold/dim/underline/inverse。
 */
export function styleKey(s: TermStyle): number {
  return (
    ((s.fg ?? -1) + 1) |
    (((s.bg ?? -1) + 1) << 8) |
    ((s.bold ? 1 : 0) << 16) |
    ((s.dim ? 1 : 0) << 17) |
    ((s.underline ? 1 : 0) << 18) |
    ((s.inverse ? 1 : 0) << 19)
  )
}

/**
 * 字符显示宽度：1 或 2（CJK / 全角 / emoji 近似）。
 *
 * 只覆盖常见区段，不引 unicode-width：面板里出现的主要是 ASCII 输出和中文提示，
 * 漏一两个生僻区段只是错位一格，比多一个依赖好。
 */
export function charWidth(cp: number): number {
  // 组合符号与零宽字符：不占位
  if (
    (cp >= 0x0300 && cp <= 0x036f) ||
    (cp >= 0x200b && cp <= 0x200f) ||
    cp === 0xfeff ||
    (cp >= 0x1ab0 && cp <= 0x1aff) ||
    (cp >= 0x20d0 && cp <= 0x20ff)
  ) {
    return 0
  }
  if (
    (cp >= 0x1100 && cp <= 0x115f) || // Hangul Jamo
    (cp >= 0x2e80 && cp <= 0x303e) || // CJK 部首 / 符号
    (cp >= 0x3041 && cp <= 0x33ff) || // 假名 + CJK 兼容
    (cp >= 0x3400 && cp <= 0x4dbf) || // CJK 扩展 A
    (cp >= 0x4e00 && cp <= 0x9fff) || // CJK 统一表意
    (cp >= 0xa000 && cp <= 0xa4cf) || // 彝文
    (cp >= 0xac00 && cp <= 0xd7a3) || // Hangul 音节
    (cp >= 0xf900 && cp <= 0xfaff) || // CJK 兼容表意
    (cp >= 0xfe30 && cp <= 0xfe6f) || // CJK 兼容形式
    (cp >= 0xff00 && cp <= 0xff60) || // 全角形式
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f300 && cp <= 0x1f64f) || // emoji
    (cp >= 0x1f900 && cp <= 0x1f9ff) ||
    (cp >= 0x20000 && cp <= 0x3fffd) // CJK 扩展 B+
  ) {
    return 2
  }
  return 1
}

/** 控制字符判定：除 CR/LF/BS/TAB/BEL/ESC 外，其余 C0 一律吃掉不显示。 */
function isSkippableControl(cp: number): boolean {
  return (
    cp < 0x20 &&
    cp !== 0x0d &&
    cp !== 0x0a &&
    cp !== 0x08 &&
    cp !== 0x09 &&
    cp !== 0x07 &&
    cp !== 0x1b
  )
}

/**
 * ANSI 解析 + 网格状态机。
 *
 * `write()` 收的是**已解码的文本**（前端用 TextDecoder stream 续接多字节，
 * 所以这里永远拿到完整字符，不用自己拼 UTF-8 断包）。
 */
export class TermGrid {
  rows: number
  cols: number
  cells: TermCell[]
  /** 滚出屏幕的行，最旧在前 */
  scrollback: TermCell[][] = []
  cursorX = 0
  cursorY = 0
  /** 光标是否可见（`?25l` 会关掉；shell 行编辑器频繁切换） */
  cursorVisible = true
  /** DECCKM：应用光标键模式，方向键要发 `ESC O A` 而不是 `ESC [ A` */
  applicationCursorKeys = false

  private pen: TermStyle = blankStyle()
  private savedX = 0
  private savedY = 0
  private savedPen: TermStyle = blankStyle()
  /** 滚动区 [top, bottom)；未设置时是整屏 */
  private scrollTop = 0
  private scrollBottom: number
  /** 交替屏幕：主屏幕内容在 `?1049h` 时藏这里 */
  private altCells: TermCell[] | null = null
  private altSavedX = 0
  private altSavedY = 0

  constructor(rows = DEFAULT_ROWS, cols = DEFAULT_COLS) {
    this.rows = Math.max(1, rows)
    this.cols = Math.max(2, cols)
    this.scrollBottom = this.rows
    this.cells = this.newScreen()
  }

  private newScreen(): TermCell[] {
    return Array.from({ length: this.rows * this.cols }, blankCell)
  }

  /** 换尺寸。保留左上角能保留的内容（终端缩窗口的标准行为），其余丢弃。 */
  resize(rows: number, cols: number): void {
    const r = Math.max(1, rows)
    const c = Math.max(2, cols)
    if (r === this.rows && c === this.cols) return
    const next = Array.from({ length: r * c }, blankCell)
    const copyRows = Math.min(r, this.rows)
    const copyCols = Math.min(c, this.cols)
    for (let y = 0; y < copyRows; y++) {
      for (let x = 0; x < copyCols; x++) {
        next[y * c + x] = this.cells[y * this.cols + x]
      }
    }
    this.cells = next
    this.rows = r
    this.cols = c
    this.scrollTop = 0
    this.scrollBottom = r
    this.cursorY = Math.min(this.cursorY, r - 1)
    this.cursorX = Math.min(this.cursorX, c - 1)
  }

  /** 清屏 + 光标回原点（对应 `clear` / Ctrl-L 的视觉效果，不动滚动缓冲）。 */
  clear(): void {
    this.cells = this.newScreen()
    this.cursorX = 0
    this.cursorY = 0
    this.scrollTop = 0
    this.scrollBottom = this.rows
  }

  /** 丢掉滚动缓冲（用户点「清空」）。 */
  clearScrollback(): void {
    this.scrollback = []
  }

  /** 取一行文本（右侧空格已裁掉），供渲染层做行签名比较。 */
  lineText(y: number): string {
    if (y < 0 || y >= this.rows) return ''
    const row = y * this.cols
    let end = this.cols
    while (end > 0 && this.cells[row + end - 1].ch === ' ') end--
    let out = ''
    for (let x = 0; x < end; x++) out += this.cells[row + x].ch
    return out
  }

  /** 一行按样式切成的 run。渲染层据此建 span（相邻同样式合并，span 数量少一个量级）。 */
  lineRuns(y: number): Array<{ text: string; key: number; style: TermStyle }> {
    if (y < 0 || y >= this.rows) return []
    const row = y * this.cols
    // 尾部默认样式的空格不进 DOM：否则每行都挂一个 span，60 列 × 24 行白占 1440 个
    let end = this.cols
    while (end > 0) {
      const c = this.cells[row + end - 1]
      if (c.ch === ' ' && isBlankStyle(c.style)) end--
      else break
    }
    const runs: Array<{ text: string; key: number; style: TermStyle }> = []
    let cur: { text: string; key: number; style: TermStyle } | null = null
    for (let x = 0; x < end; x++) {
      const cell = this.cells[row + x]
      const key = styleKey(cell.style)
      if (cur && cur.key === key) {
        cur.text += cell.ch
      } else {
        cur = { text: cell.ch, key, style: cell.style }
        runs.push(cur)
      }
    }
    return runs
  }

  // ── 写入口 ──

  write(text: string): void {
    let i = 0
    while (i < text.length) {
      const ch = text[i]
      const cp = text.codePointAt(i) as number
      i += ch.length // 代理对按一个字符走

      if (ch === '\x1b') {
        i = this.escape(text, i)
        continue
      }
      if (ch === '\r') {
        this.cursorX = 0
        continue
      }
      if (ch === '\n') {
        // LF = 换行**且归列**，不是严格 VT 的「只下移、列不变」。
        // 理由：程序发裸 `\n` 是常态（`git log` / `printf` / 多数 CLI），而
        // 真终端不阶梯状是因为 tty 驱动的 ONLCR（Unix termios 默认开）与
        // ConPTY 都会先把 `\n` 翻成 `\r\n`。这里直接补上这一步，
        // 省得依赖两端各自的行为——漏一端的表现就是整屏楼梯纹。
        this.cursorX = 0
        this.lineFeed()
        continue
      }
      if (ch === '\b') {
        if (this.cursorX > 0) this.cursorX--
        continue
      }
      if (ch === '\t') {
        this.cursorX = Math.min(this.cols - 1, (Math.floor(this.cursorX / 8) + 1) * 8)
        continue
      }
      if (ch === '\x07') continue // BEL
      const code = cp
      if (isSkippableControl(code)) continue
      if (code === 0x7f) {
        // DEL：某些程序用它当退格
        if (this.cursorX > 0) this.cursorX--
        continue
      }
      this.putChar(ch, charWidth(code))
    }
  }

  /** 写一个字符（可能宽 2 列）。返回 false = 已被滚动吃掉，无需重绘整行。 */
  private putChar(ch: string, width: number): void {
    if (this.cursorX >= this.cols) {
      // 自动折行：光标停在右边界后，下一个字符触发换行
      this.cursorX = 0
      this.lineFeed()
    }
    const w = width === 2 && this.cursorX + 1 < this.cols ? 2 : 1
    this.setCell(this.cursorY, this.cursorX, ch)
    if (w === 2) this.setCell(this.cursorY, this.cursorX + 1, '')
    this.cursorX += w
  }

  /** 写格子。处理宽字符的「半个字」被窄字符覆盖的情况。 */
  private setCell(y: number, x: number, ch: string): void {
    if (y < 0 || y >= this.rows || x < 0 || x >= this.cols) return
    const idx = y * this.cols + x
    const prev = this.cells[idx]
    // 覆盖到一个宽字的后半格：把前半格也擦掉
    if (prev.ch === '' && x > 0) {
      this.cells[idx - 1] = blankCell()
    }
    // 覆盖到一个宽字的前半格：把后半格也擦掉
    if (prev.ch !== '' && prev.ch !== ' ' && x + 1 < this.cols && this.cells[idx + 1].ch === '') {
      this.cells[idx + 1] = blankCell()
    }
    this.cells[idx] = { ch, style: { ...this.pen } }
  }

  private lineFeed(): void {
    if (this.cursorY === this.scrollBottom - 1) {
      this.scrollUp(1)
    } else if (this.cursorY < this.rows - 1) {
      this.cursorY++
    }
  }

  /** 上滚 n 行：顶部行进滚动缓冲，底部补空行。 */
  private scrollUp(n: number): void {
    const top = this.scrollTop
    const bottom = this.scrollBottom
    for (let k = 0; k < n; k++) {
      if (top >= bottom) break
      const row = this.cells.slice(top * this.cols, (top + 1) * this.cols)
      this.scrollback.push(row)
      if (this.scrollback.length > SCROLLBACK_LIMIT) {
        this.scrollback.splice(0, this.scrollback.length - SCROLLBACK_LIMIT)
      }
      // 区段内整体上移一行
      for (let y = top; y < bottom - 1; y++) {
        for (let x = 0; x < this.cols; x++) {
          this.cells[y * this.cols + x] = this.cells[(y + 1) * this.cols + x]
        }
      }
      for (let x = 0; x < this.cols; x++) this.cells[(bottom - 1) * this.cols + x] = blankCell()
    }
  }

  private scrollDown(n: number): void {
    const top = this.scrollTop
    const bottom = this.scrollBottom
    for (let k = 0; k < n; k++) {
      if (top >= bottom) break
      for (let y = bottom - 1; y > top; y--) {
        for (let x = 0; x < this.cols; x++) {
          this.cells[y * this.cols + x] = this.cells[(y - 1) * this.cols + x]
        }
      }
      for (let x = 0; x < this.cols; x++) this.cells[top * this.cols + x] = blankCell()
    }
  }

  // ── 转义序列 ──

  /** 处理 ESC 之后的序列，返回新的读取下标。 */
  private escape(text: string, start: number): number {
    if (start >= text.length) return start // ESC 在结尾：丢
    const kind = text[start]
    switch (kind) {
      case '[':
        return this.csi(text, start + 1)
      case ']':
        return this.osc(text, start + 1)
      case '(':
      case ')':
      case '*':
      case '+':
      case '-':
      case '.':
      case '/':
        return start + 2 // 字符集选择：吃掉一个字符
      case '7':
        this.savedX = this.cursorX
        this.savedY = this.cursorY
        this.savedPen = { ...this.pen }
        return start + 1
      case '8':
        this.cursorX = Math.min(this.savedX, this.cols - 1)
        this.cursorY = Math.min(this.savedY, this.rows - 1)
        this.pen = { ...this.savedPen }
        return start + 1
      case 'D':
        this.lineFeed()
        return start + 1
      case 'E':
        this.cursorX = 0
        this.lineFeed()
        return start + 1
      case 'M': {
        // 反向索引：在顶部则下滚
        if (this.cursorY === this.scrollTop) {
          this.scrollDown(1)
        } else if (this.cursorY > 0) {
          this.cursorY--
        }
        return start + 1
      }
      case 'c':
        this.clear()
        this.pen = blankStyle()
        return start + 1
      default:
        return start + 1
    }
  }

  /** OSC（`ESC ] ... BEL` / `ESC \`）：标题之类，整段吃掉。 */
  private osc(text: string, start: number): number {
    let i = start
    while (i < text.length) {
      const c = text[i]
      if (c === '\x07') return i + 1
      if (c === '\x1b' && text[i + 1] === '\\') return i + 2
      i++
    }
    return i
  }

  /**
   * CSI：`ESC [ 参数 中间字节 结束字节`。
   * 参数是 `0-9 ; :`，结束字节在 0x40..0x7e。私有前缀（`?` `>` `=`）单独记。
   */
  private csi(text: string, start: number): number {
    let i = start
    let params = ''
    let privateMark = ''
    while (i < text.length) {
      const c = text[i]
      if (c === '?' || c === '>' || c === '<' || c === '=') {
        privateMark += c
        i++
      } else if ((c >= '0' && c <= '9') || c === ';' || c === ':') {
        params += c
        i++
      } else if (c === ' ' || c === '!') {
        i++ // 中间字节，忽略
      } else {
        break
      }
    }
    if (i >= text.length) return i // 序列被截断（read 边界）：丢
    const final = text[i]
    const nums = params.split(';').map(p => (p === '' ? 0 : Number.parseInt(p, 10) || 0))
    this.dispatchCsi(final, nums, privateMark)
    return i + 1
  }

  private dispatchCsi(final: string, rawNums: number[], privateMark: string): void {
    const n = (idx: number, dflt: number) => {
      const v = rawNums[idx]
      return v === undefined || Number.isNaN(v) || v === 0 ? dflt : v
    }
    switch (final) {
      case 'm':
        this.sgr(rawNums)
        return
      case 'A':
        this.cursorY = Math.max(this.scrollTop, this.cursorY - n(0, 1))
        return
      case 'B':
        this.cursorY = Math.min(this.scrollBottom - 1, this.cursorY + n(0, 1))
        return
      case 'C':
        this.cursorX = Math.min(this.cols - 1, this.cursorX + n(0, 1))
        return
      case 'D':
        this.cursorX = Math.max(0, this.cursorX - n(0, 1))
        return
      case 'E':
        this.cursorY = Math.min(this.scrollBottom - 1, this.cursorY + n(0, 1))
        this.cursorX = 0
        return
      case 'F':
        this.cursorY = Math.max(this.scrollTop, this.cursorY - n(0, 1))
        this.cursorX = 0
        return
      case 'G':
      case '`':
        this.cursorX = Math.min(this.cols - 1, Math.max(0, n(0, 1) - 1))
        return
      case 'd':
        this.cursorY = Math.min(this.rows - 1, Math.max(0, n(0, 1) - 1))
        return
      case 'H':
      case 'f':
        this.cursorY = Math.min(this.rows - 1, Math.max(0, n(0, 1) - 1))
        this.cursorX = Math.min(this.cols - 1, Math.max(0, n(1, 1) - 1))
        return
      case 'J':
        this.eraseDisplay(n(0, 0))
        return
      case 'K':
        this.eraseLine(n(0, 0))
        return
      case 'L': {
        // 插行：光标处起插入 count 个空行，原行往下推（滚动区内）
        const savedX = this.cursorX
        this.cursorX = 0
        this.scrollDownAt(this.cursorY, n(0, 1))
        this.cursorX = savedX
        return
      }
      case 'M': {
        const count = n(0, 1)
        const savedX = this.cursorX
        this.cursorX = 0
        this.scrollUpAt(this.cursorY, count)
        this.cursorX = savedX
        return
      }
      case 'P': {
        // 删字符：光标处起向左缩
        const count = n(0, 1)
        const row = this.cursorY * this.cols
        for (let x = this.cursorX; x < this.cols; x++) {
          this.cells[row + x] = x + count < this.cols ? this.cells[row + x + count] : blankCell()
        }
        return
      }
      case '@': {
        // 插字符：光标处起向右推
        const count = n(0, 1)
        const row = this.cursorY * this.cols
        for (let x = this.cols - 1; x >= this.cursorX; x--) {
          this.cells[row + x] =
            x - count >= this.cursorX ? this.cells[row + x - count] : blankCell()
        }
        return
      }
      case 'X': {
        // 擦除 count 个字符（不清样式以外的内容时用空格覆盖）
        const count = n(0, 1)
        const row = this.cursorY * this.cols
        for (let x = this.cursorX; x < Math.min(this.cols, this.cursorX + count); x++) {
          this.cells[row + x] = blankCell()
        }
        return
      }
      case 'S':
        this.scrollUp(n(0, 1))
        return
      case 'T':
        this.scrollDown(n(0, 1))
        return
      case 'r': {
        const top = n(0, 1) - 1
        const bottom = n(1, this.rows) - 1
        if (top >= 0 && bottom > top && bottom < this.rows) {
          this.scrollTop = top
          this.scrollBottom = bottom + 1
        } else {
          this.scrollTop = 0
          this.scrollBottom = this.rows
        }
        this.cursorX = 0
        this.cursorY = this.scrollTop
        return
      }
      case 's':
        this.savedX = this.cursorX
        this.savedY = this.cursorY
        return
      case 'u':
        this.cursorX = Math.min(this.savedX, this.cols - 1)
        this.cursorY = Math.min(this.savedY, this.rows - 1)
        return
      case 'h':
        if (privateMark === '?') {
          for (const p of rawNums) {
            if (p === 1) this.applicationCursorKeys = true
            if (p === 25) this.cursorVisible = true
            if (p === 47 || p === 1047 || p === 1049) this.enterAlt()
          }
        }
        return
      case 'l':
        if (privateMark === '?') {
          for (const p of rawNums) {
            if (p === 1) this.applicationCursorKeys = false
            if (p === 25) this.cursorVisible = false
            if (p === 47 || p === 1047 || p === 1049) this.leaveAlt()
          }
        }
        return
      case 'n':
      case 'c':
      case 't':
        // 设备状态查询 / 终端类型查询：真终端要回一份 DSR。
        // 这里不回——面板不是真 console，回了反而可能让程序卡在等待上。
        // 需要设备查询的程序（极少数）会超时继续，可接受。
        return
      default:
        return
    }
  }

  /** 在指定行处插入 count 个空行（`ESC [ nM` 删除语义的反向）。 */
  private scrollDownAt(y: number, count: number): void {
    const top = Math.max(this.scrollTop, y)
    const bottom = this.scrollBottom
    for (let k = 0; k < count; k++) {
      if (top >= bottom) break
      for (let yy = bottom - 1; yy > top; yy--) {
        for (let x = 0; x < this.cols; x++) {
          this.cells[yy * this.cols + x] = this.cells[(yy - 1) * this.cols + x]
        }
      }
      for (let x = 0; x < this.cols; x++) this.cells[top * this.cols + x] = blankCell()
    }
  }

  /** 在指定行处删除 count 行（`ESC [ nM`）。 */
  private scrollUpAt(y: number, count: number): void {
    const top = Math.max(this.scrollTop, y)
    const bottom = this.scrollBottom
    for (let k = 0; k < count; k++) {
      if (top >= bottom) break
      for (let yy = top; yy < bottom - 1; yy++) {
        for (let x = 0; x < this.cols; x++) {
          this.cells[yy * this.cols + x] = this.cells[(yy + 1) * this.cols + x]
        }
      }
      for (let x = 0; x < this.cols; x++) this.cells[(bottom - 1) * this.cols + x] = blankCell()
    }
  }

  private eraseDisplay(mode: number): void {
    if (mode === 0) {
      this.eraseLine(0)
      for (let y = this.cursorY + 1; y < this.rows; y++) this.clearRow(y)
    } else if (mode === 1) {
      this.eraseLine(1)
      for (let y = 0; y < this.cursorY; y++) this.clearRow(y)
    } else {
      for (let y = 0; y < this.rows; y++) this.clearRow(y)
    }
  }

  private eraseLine(mode: number): void {
    const row = this.cursorY * this.cols
    if (mode === 0) {
      for (let x = this.cursorX; x < this.cols; x++) this.cells[row + x] = blankCell()
    } else if (mode === 1) {
      for (let x = 0; x <= this.cursorX && x < this.cols; x++) this.cells[row + x] = blankCell()
    } else {
      this.clearRow(this.cursorY)
    }
  }

  private clearRow(y: number): void {
    const row = y * this.cols
    for (let x = 0; x < this.cols; x++) this.cells[row + x] = blankCell()
  }

  /** SGR。支持 0/1/2/4/7/22/24/27、30-37/90-97、40-47/100-107、38;5;n / 48;5;n。 */
  private sgr(nums: number[]): void {
    if (nums.length === 0) {
      this.pen = blankStyle()
      return
    }
    let i = 0
    while (i < nums.length) {
      const p = nums[i]
      switch (p) {
        case 0:
          this.pen = blankStyle()
          break
        case 1:
          this.pen.bold = true
          break
        case 2:
          this.pen.dim = true
          break
        case 4:
          this.pen.underline = true
          break
        case 7:
          this.pen.inverse = true
          break
        case 21:
        case 22:
          this.pen.bold = false
          this.pen.dim = false
          break
        case 24:
          this.pen.underline = false
          break
        case 27:
          this.pen.inverse = false
          break
        case 39:
          this.pen.fg = null
          break
        case 49:
          this.pen.bg = null
          break
        default:
          if (p >= 30 && p <= 37) this.pen.fg = p - 30
          else if (p >= 40 && p <= 47) this.pen.bg = p - 40
          else if (p >= 90 && p <= 97) this.pen.fg = p - 90 + 8
          else if (p >= 100 && p <= 107) this.pen.bg = p - 100 + 8
          else if ((p === 38 || p === 48) && nums[i + 1] === 5) {
            const idx = nums[i + 2]
            if (idx !== undefined) {
              if (p === 38) this.pen.fg = idx
              else this.pen.bg = idx
            }
            i += 2
          } else if ((p === 38 || p === 48) && nums[i + 1] === 2) {
            // 真彩色：取前 8 色近似（面板不渲染 24 位色）
            const r = nums[i + 2] ?? 0
            const g = nums[i + 3] ?? 0
            const b = nums[i + 4] ?? 0
            const approx = approximate256(r, g, b)
            if (p === 38) this.pen.fg = approx
            else this.pen.bg = approx
            i += 4
          }
          break
      }
      i++
    }
  }

  private enterAlt(): void {
    if (this.altCells) return
    this.altSavedX = this.cursorX
    this.altSavedY = this.cursorY
    this.altCells = this.cells
    this.cells = this.newScreen()
    this.cursorX = 0
    this.cursorY = 0
    this.scrollTop = 0
    this.scrollBottom = this.rows
  }

  private leaveAlt(): void {
    if (!this.altCells) return
    this.cells = this.altCells
    this.altCells = null
    this.cursorX = Math.min(this.altSavedX, this.cols - 1)
    this.cursorY = Math.min(this.altSavedY, this.rows - 1)
    this.scrollTop = 0
    this.scrollBottom = this.rows
  }
}

/**
 * 24 位色近似到 xterm 256 索引。
 *
 * 面板只渲染 16 个 CSS 变量色 + 256 色立方体，不支持真彩色。多数程序发的是
 * 16 色，遇到 truecolor（少数主题）时近似一下，颜色不会准但不会丢。
 */
export function approximate256(r: number, g: number, b: number): number {
  const toCube = (v: number) => Math.round((v / 255) * 5)
  const cube = (v: number) => (v === 0 ? 0 : 55 + v * 40)
  const ri = toCube(r)
  const gi = toCube(g)
  const bi = toCube(b)
  // 立方体色 vs 灰度梯：谁近取谁
  const dr = cube(ri) - r
  const dg = cube(gi) - g
  const db = cube(bi) - b
  const cubeDist = dr * dr + dg * dg + db * db
  const gray = Math.round((r + g + b) / 3)
  const grayIdx = 232 + Math.max(0, Math.min(23, Math.round(((gray - 8) / 247) * 23)))
  const grayVal = 8 + (grayIdx - 232) * 10
  const grayDist = (grayVal - r) ** 2 + (grayVal - g) ** 2 + (grayVal - b) ** 2
  if (cubeDist <= grayDist) return 16 + 36 * ri + 6 * gi + bi
  return grayIdx
}

/** xterm 256 色索引 → CSS 颜色。0-15 交给 CSS 变量（跟着主题走），16+ 在这里算。 */
export function paletteColor(index: number): string {
  if (index < 0) return 'var(--term-default)'
  if (index < 16) return `var(--term-${index})`
  if (index < 232) {
    const i = index - 16
    const r = Math.floor(i / 36)
    const g = Math.floor((i % 36) / 6)
    const b = i % 6
    const v = (n: number) => (n === 0 ? 0 : 55 + n * 40)
    return `rgb(${v(r)},${v(g)},${v(b)})`
  }
  const gray = 8 + (index - 232) * 10
  return `rgb(${gray},${gray},${gray})`
}
