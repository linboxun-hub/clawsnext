/**
 * RailTerminalPanel — 右侧「终端」面板：内嵌一个真 shell 会话。
 *
 * ## 链路
 *
 * ```
 * 键盘 ──► rail_terminal_write(id, "\r")          [invoke]
 * 后端 ──► rail-terminal-data {id, data:base64}   [Tauri 事件，读线程推]
 *       ──► atob → TextDecoder({stream:true}) ──► TermGrid.write()
 *       ──► rAF 合并 ──► 按行 diff 重建脏行的 DOM
 * ```
 *
 * 输出是**推**的不是**拉**的：不轮询。一次 `cargo build` 刷屏时后端把 32KB
 * 合成一个事件过来，前端在同一帧里画完，看起来就是连续滚动。
 *
 * ## 为什么没有 xterm.js
 *
 * 本机 npm 无网络，装不上。渲染器是 `./termGrid.ts` 里手写的 ANSI 子集：
 * 覆盖命令输出 + shell 行编辑，全屏 TUI（vim/htop）不完美。所以面板给了
 * 一条明确的出口——「在系统终端打开」直接 spawn 真终端，不把用户困在面板里。
 *
 * ## 尺寸
 *
 * cols/rows 不是猜的：ResizeObserver 实测容器，用一根探针 span 量出等宽字宽与
 * 行高，再除。容器在 360..560px 之间可拖拽，写死 80×24 会出现横向滚动条
 * 或者一半空白。防抖 120ms：拖拽手柄时每秒能触发几十次 resize，每次都 IPC
 * 会让 shell 忙于重排。
 *
 * ## 生命周期
 *
 * mount → 量尺寸 → spawn；resize → rail_terminal_resize；unmount → kill。
 * 会话 id 存在 ref 里，事件监听按 id 过滤——面板可能被 React 重挂
 * （StrictMode 双挂 / 切 tab 再切回），早一个会话的事件不能画到新网格上。
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { listen } from '../../../core/bridge'
import {
  railTerminalKill,
  railTerminalResize,
  railTerminalSpawn,
  railTerminalWrite,
} from '../../lib/api'
import { RailIconTerminal } from '../railIcons'
import type { RailTranslate } from './slotDefs'
import { TermGrid, paletteColor, styleKey, type TermStyle } from './termGrid'

/** `rail_terminal_spawn` 的返回（见 api.ts 的同名封装） */
interface RailTerminalSession {
  id: string
  shell: string
  cwd: string
  cols: number
  rows: number
}

/** base64 → 字节。atob 在本机 webview 可用；失败返回 null（不让坏数据炸掉渲染）。 */
function b64ToBytes(b64: string): Uint8Array | null {
  try {
    const bin = atob(b64)
    const out = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
    return out
  } catch {
    return null
  }
}

/** 等宽字宽（px）。探针 50 个 "0" 量总宽再除，比单个字符准（避开亚像素抖动）。 */
function measureCharWidth(el: HTMLElement): number {
  const probe = document.createElement('span')
  probe.style.position = 'absolute'
  probe.style.top = '0'
  probe.style.left = '0'
  probe.style.visibility = 'hidden'
  probe.style.whiteSpace = 'pre'
  probe.textContent = '0'.repeat(50)
  el.appendChild(probe)
  const w = probe.getBoundingClientRect().width / 50
  probe.remove()
  return w > 0 ? w : 7.2
}

function measureLineHeight(el: HTMLElement): number {
  const probe = document.createElement('span')
  probe.style.position = 'absolute'
  probe.style.top = '0'
  probe.style.left = '0'
  probe.style.visibility = 'hidden'
  probe.textContent = 'X'
  el.appendChild(probe)
  const h = probe.getBoundingClientRect().height
  probe.remove()
  return h > 0 ? h : 16
}

/**
 * 把一次按键转成要发给 PTY 的字节序列。
 *
 * 纯函数、单独导出：这是面板唯一「知道终端语义」的地方，值得钉测试。
 * `appCursor`（DECCKM）决定方向键发 `ESC [ A` 还是 `ESC O A` —— vim 会切这个
 * 模式，发错格式它的 hjkl 就没反应。
 */
export function keyToBytes(
  key: string,
  opts: { ctrl: boolean; alt: boolean; appCursor: boolean },
): string | null {
  const { ctrl, alt, appCursor } = opts
  if (ctrl) {
    // Ctrl+字母 = 0x01..0x1a。Ctrl+C 中断、Ctrl+D EOF、Ctrl+L 清屏、Ctrl+Z 挂起
    if (key.length === 1 && /[a-z]/i.test(key)) {
      return String.fromCharCode(key.toUpperCase().charCodeAt(0) - 64)
    }
    if (key === ' ') return '\x00'
    if (key === '[') return '\x1b'
    if (key === '\\') return '\x1c'
    if (key === ']') return '\x1d'
    if (key === '_') return '\x1f'
    return null
  }
  const arrow = (final: string) => (appCursor ? `\x1bO${final}` : `\x1b[${final}`)
  switch (key) {
    case 'Enter':
      return '\r'
    case 'Backspace':
      return '\x7f'
    case 'Tab':
      return '\t'
    case 'Escape':
      return '\x1b'
    case 'ArrowUp':
      return arrow('A')
    case 'ArrowDown':
      return arrow('B')
    case 'ArrowRight':
      return arrow('C')
    case 'ArrowLeft':
      return arrow('D')
    case 'Home':
      return '\x1b[H'
    case 'End':
      return '\x1b[F'
    case 'PageUp':
      return '\x1b[5~'
    case 'PageDown':
      return '\x1b[6~'
    case 'Delete':
      return '\x1b[3~'
    case 'Insert':
      return '\x1b[2~'
    default:
      break
  }
  // 可打印字符（含空格）。Alt+字符 = ESC 前缀（元键）
  if (key.length === 1) return alt ? `\x1b${key}` : key
  return null
}

type Phase = 'booting' | 'live' | 'dead' | 'failed'

export function RailTerminalPanel({ t }: { t: RailTranslate }) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const gridRef = useRef<TermGrid | null>(null)
  const sessionRef = useRef<string | null>(null)
  const rowsRef = useRef<HTMLDivElement[]>([])
  const sigRef = useRef<string[]>([])
  const decoderRef = useRef<TextDecoder | null>(null)
  /** 待画的数据：事件可能在两次 rAF 之间来很多次，合并到一帧里画 */
  const dirtyRef = useRef(false)
  const rafRef = useRef<number | null>(null)
  const charWRef = useRef(7.2)
  const lineHRef = useRef(16)
  /** 启动失败的原因（PTY 打不开 / shell 起不来 / 目录不存在） */
  const [error, setError] = useState<string | null>(null)
  const [phase, setPhase] = useState<Phase>('booting')
  /** 重启用：每次 +1 让 effect 重新跑（会话要整套重建） */
  const [gen, setGen] = useState(0)
  /** 显示用：跑的是哪个 shell、在哪个目录 */
  const [meta, setMeta] = useState<{ shell: string; cwd: string } | null>(null)

  // ── 网格 ──

  const ensureRows = useCallback((rows: number) => {
    const host = hostRef.current
    if (!host) return
    while (rowsRef.current.length > rows) {
      const el = rowsRef.current.pop()
      el?.remove()
    }
    while (rowsRef.current.length < rows) {
      const el = document.createElement('div')
      el.className = 'rail-term-row'
      host.appendChild(el)
      rowsRef.current.push(el)
    }
  }, [])

  /** 重建一行的 DOM。签名（文本+样式键序列+光标位）没变就跳过——刷屏时大多数行不动。 */
  const paintRow = useCallback((y: number) => {
    const grid = gridRef.current
    const el = rowsRef.current[y]
    if (!grid || !el) return
    const runs = grid.lineRuns(y)
    const cursorX = grid.cursorVisible && grid.cursorY === y ? grid.cursorX : -1
    // 光标位必须进签名：shell 行编辑器常常只发一个 `ESC[1D` 挪光标而不重画内容，
    // 不进签名的话按左/右键时画面上的光标不动。
    const sig = `${cursorX}|${runs.map(r => `${styleKey(r.style)}:${r.text}`).join('|')}`
    if (sigRef.current[y] === sig) return
    sigRef.current[y] = sig

    // 光标行：把光标并进这一行的 span 流，省一个绝对定位层。
    // 已知限制：col 按**字符数**累加，而宽字符（CJK）在网格里占 2 列 ——
    // 含中文的行上光标会偏。窄栏终端里中文输出少见，不为它引入按列测量的成本。
    el.textContent = ''
    let col = 0
    for (const run of runs) {
      if (run.text === '') continue
      const span = document.createElement('span')
      applyStyle(span, run.style)
      if (cursorX >= col && cursorX < col + run.text.length) {
        const at = cursorX - col
        span.append(document.createTextNode(run.text.slice(0, at)))
        const cur = document.createElement('span')
        cur.className = 'rail-term-cursor'
        cur.textContent = run.text[at] || ' '
        span.append(cur)
        if (at + 1 < run.text.length) {
          span.append(document.createTextNode(run.text.slice(at + 1)))
        }
      } else {
        span.textContent = run.text
      }
      el.append(span)
      col += run.text.length
    }
    // 光标在行尾（run 全被跳过 / 空行）
    if (cursorX >= col) {
      const cur = document.createElement('span')
      cur.className = 'rail-term-cursor'
      cur.textContent = ' '
      el.append(cur)
    }
  }, [])

  const paint = useCallback(() => {
    rafRef.current = null
    const grid = gridRef.current
    if (!grid) return
    ensureRows(grid.rows)
    for (let y = 0; y < grid.rows; y++) paintRow(y)
  }, [ensureRows, paintRow])

  const schedulePaint = useCallback(() => {
    if (dirtyRef.current) return
    dirtyRef.current = true
    rafRef.current = requestAnimationFrame(() => {
      dirtyRef.current = false
      paint()
    })
  }, [paint])

  // ── 启动 ──

  useEffect(() => {
    const host = hostRef.current
    if (!host) return

    let disposed = false
    let unlistenData: (() => void) | null = null
    let unlistenExit: (() => void) | null = null

    // 先量尺寸再 spawn：把 80×24 当默认值传给后端只是让 shell 先按错的尺寸排版，
    // 紧接着一个 resize 会再排一次，肉眼能看到闪一下。
    const rect = host.getBoundingClientRect()
    charWRef.current = measureCharWidth(host)
    lineHRef.current = measureLineHeight(host)
    const cols = Math.max(20, Math.min(500, Math.floor(rect.width / charWRef.current) || 80))
    const rows = Math.max(4, Math.min(200, Math.floor(rect.height / lineHRef.current) || 24))

    gridRef.current = new TermGrid(rows, cols)
    sigRef.current = []
    ensureRows(rows)
    setPhase('booting')
    setError(null)

    void (async () => {
      let spawned: RailTerminalSession | null
      try {
        spawned = await railTerminalSpawn('', cols, rows)
      } catch (e) {
        if (disposed) return
        setError(e instanceof Error ? e.message : String(e))
        setPhase('failed')
        return
      }
      // invoke 的返回类型在本仓是 T | null（bridge 的签名如此）。真为 null 说明
      // 前后端通道没就绪，按失败处理——不能让后面一堆 spawned.x 静默变成 undefined
      if (!spawned) {
        if (disposed) return
        setError(t('rail.gitIpcFailed'))
        setPhase('failed')
        return
      }
      if (disposed) {
        // 组件在 spawn 途中就被卸载了：会话已经起来，必须收掉，否则留一个孤儿 shell
        void railTerminalKill(spawned.id)
        return
      }
      sessionRef.current = spawned.id
      setMeta({ shell: spawned.shell, cwd: spawned.cwd })
      setPhase('live')
      host.focus()
      paint()

      unlistenData = await listen<{ id: string; data: string }>('rail-terminal-data', p => {
        if (p.id !== sessionRef.current) return
        const bytes = b64ToBytes(p.data)
        if (!bytes) return
        if (!decoderRef.current) decoderRef.current = new TextDecoder('utf-8')
        // stream:true —— 跨 read 边界续接多字节字符，汉字不会被劈成两个 �
        const text = decoderRef.current.decode(bytes, { stream: true })
        if (text) {
          gridRef.current?.write(text)
          schedulePaint()
        }
      })
      unlistenExit = await listen<{ id: string; code: number | null }>('rail-terminal-exit', p => {
        if (p.id !== sessionRef.current) return
        setPhase('dead')
      })
      // listen 期间可能又被卸载了
      if (disposed) {
        unlistenData?.()
        unlistenExit?.()
      }
    })()

    return () => {
      disposed = true
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current)
      unlistenData?.()
      unlistenExit?.()
      const id = sessionRef.current
      sessionRef.current = null
      decoderRef.current = null
      if (id) void railTerminalKill(id)
    }
  }, [gen, ensureRows, paint, schedulePaint])

  // ── 尺寸 ──

  useEffect(() => {
    const host = hostRef.current
    if (!host || typeof ResizeObserver === 'undefined') return
    let timer: number | null = null
    const ro = new ResizeObserver(() => {
      if (timer != null) window.clearTimeout(timer)
      // 防抖：拖拽手柄时 resize 每秒几十次，每次都 IPC 会让 shell 忙于重排
      timer = window.setTimeout(() => {
        timer = null
        const grid = gridRef.current
        const id = sessionRef.current
        if (!grid || !id) return
        const rect = host.getBoundingClientRect()
        const cols = Math.max(20, Math.min(500, Math.floor(rect.width / charWRef.current)))
        const rows = Math.max(4, Math.min(200, Math.floor(rect.height / lineHRef.current)))
        if (cols === grid.cols && rows === grid.rows) return
        grid.resize(rows, cols)
        sigRef.current = []
        ensureRows(grid.rows)
        paint()
        void railTerminalResize(id, cols, rows).catch(() => {
          // 会话可能刚死：resize 失败不该弹错，下一次退出事件会把状态切走
        })
      }, 120)
    })
    ro.observe(host)
    return () => {
      ro.disconnect()
      if (timer != null) window.clearTimeout(timer)
    }
  }, [ensureRows, paint])

  // ── 输入 ──

  const onKeyDown = useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
    const grid = gridRef.current
    const id = sessionRef.current
    if (!grid || !id) return
    // 组合键（IME）与浏览器快捷键放行
    if (e.metaKey || (e.altKey && e.ctrlKey)) return
    const bytes = keyToBytes(e.key, {
      ctrl: e.ctrlKey,
      alt: e.altKey,
      appCursor: grid.applicationCursorKeys,
    })
    if (bytes == null) return
    e.preventDefault()
    // 会话刚死时 write 会失败：那是退出事件要处理的事，不该在这里冒未处理的拒绝
    void railTerminalWrite(id, bytes).catch(() => {})
  }, [])

  const restart = useCallback(() => {
    setGen(g => g + 1)
  }, [])

  return (
    <div className="rail-term">
      <div className="rail-term-bar">
        <RailIconTerminal size={13} />
        <span className="rail-term-shell" title={meta?.cwd || ''}>
          {meta?.shell || t('common.loading')}
        </span>
        <button
          type="button"
          className="rail-term-btn"
          onClick={() => {
            gridRef.current?.clear()
            gridRef.current?.clearScrollback()
            sigRef.current = []
            paint()
          }}
          title={t('rail.termClear')}
        >
          {t('rail.termClear')}
        </button>
        <button
          type="button"
          className="rail-term-btn"
          onClick={restart}
          title={t('rail.termRestart')}
        >
          {t('rail.termRestart')}
        </button>
      </div>

      {/* tabIndex=0 才能收键盘；contentEditable 不用——那会把输入也插进 DOM */}
      <div
        className="rail-term-host"
        ref={hostRef}
        role="textbox"
        aria-label={t('rail.terminal')}
        tabIndex={0}
        onKeyDown={onKeyDown}
      />

      {phase === 'booting' && <div className="rail-term-mask">{t('common.loading')}</div>}
      {phase === 'failed' && (
        <div className="rail-term-mask is-error">
          <div className="rail-term-mask-title">{t('rail.termFailed')}</div>
          <div className="rail-term-mask-hint">{error}</div>
          <button type="button" className="rail-term-btn is-primary" onClick={restart}>
            {t('rail.termRestart')}
          </button>
        </div>
      )}
      {phase === 'dead' && (
        <div className="rail-term-mask">
          <div className="rail-term-mask-title">{t('rail.termExited')}</div>
          <button type="button" className="rail-term-btn is-primary" onClick={restart}>
            {t('rail.termRestart')}
          </button>
        </div>
      )}

      <div className="rail-term-foot">
        <span className="rail-term-tip">{t('rail.termTip')}</span>
      </div>
    </div>
  )
}

/** 把网格样式写成内联 CSS。0-15 色走 CSS 变量（跟主题），16+ 是算出来的 hex。 */
function applyStyle(el: HTMLSpanElement, s: TermStyle): void {
  let css = ''
  if (s.fg != null) css += `color:${paletteColor(s.fg)};`
  if (s.bg != null) css += `background:${paletteColor(s.bg)};`
  if (s.bold) css += 'font-weight:600;'
  if (s.dim) css += 'opacity:.62;'
  if (s.underline) css += 'text-decoration:underline;'
  // SGR 7（反显）= 前景背景互换。用 filter 而不是手算交换：默认色是 CSS 变量，
  // JS 侧算不出「另一个」是什么。filter 只作用于本 span，不影响相邻 run。
  if (s.inverse) css += 'filter:invert(1);'
  el.style.cssText = css
}
