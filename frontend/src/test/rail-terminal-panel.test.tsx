/**
 * 右侧「终端」面板的**组件层**：DOM 渲染循环、事件订阅、按键与生命周期。
 *
 * 网格与 ANSI 解析在 ./term-grid.test.ts 里单独钉（纯逻辑）。
 * 这里补它盖不到的部分：面板怎么把后端事件变成 DOM、怎么把按键变成字节、
 * 卸载时会不会漏掉会话。后端本身（PTY / 推流）跑在 Rust 侧，由
 * `cargo test -p clawsnext-desktop --bin clawsnext rail_terminal` 覆盖。
 *
 * Tauri bridge 与 api 全部 mock —— 测试不碰真 PTY，也不会起 shell。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'

// 读源码用的 fs。**不能静态 import 'node:fs'**：本仓没装 @types/node，
// 而 `npm run build` 的 tsc 会把 src/**/*.test.tsx 一起编——静态 import 直接
// 让发布构建挂掉（2026-11-25 实测）。动态 import + 本地类型断言是既有约定
// （SideChatPanel.test.tsx 同款），tsc 与 vitest 两边都过得去。
const { readFileSync } = (await import('node:' + 'fs')) as {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readFileSync: (p: any, enc: string) => string
}
const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8')
const apiSrc = read('../main-window/lib/api.ts')

interface RailTerminalSession {
  id: string
  shell: string
  cwd: string
  cols: number
  rows: number
}

/** 由 mock 的 listen 收集到的订阅，测试里手动触发 */
type Handler = (payload: unknown) => void
const listeners = new Map<string, Handler[]>()

vi.mock('../core/bridge', () => ({
  listen: vi.fn(async (event: string, handler: Handler) => {
    const list = listeners.get(event) ?? []
    list.push(handler)
    listeners.set(event, list)
    return () => {
      const cur = listeners.get(event) ?? []
      listeners.set(
        event,
        cur.filter(h => h !== handler),
      )
    }
  }),
}))

const session = (id: string): RailTerminalSession => ({
  id,
  shell: 'pwsh',
  cwd: 'D:\\work',
  cols: 80,
  rows: 24,
})

const spawnMock = vi.fn(async (_cwd: string, _cols: number, _rows: number) => session('sess-1'))
const writeMock = vi.fn(async (_id: string, _data: string) => {})
const resizeMock = vi.fn(async (_id: string, _cols: number, _rows: number) => {})
const killMock = vi.fn(async (_id: string) => {})

vi.mock('../main-window/lib/api', () => ({
  railTerminalSpawn: (cwd: string, cols: number, rows: number) =>
    spawnMock(cwd, cols, rows),
  railTerminalWrite: (id: string, data: string) => writeMock(id, data),
  railTerminalResize: (id: string, cols: number, rows: number) => resizeMock(id, cols, rows),
  railTerminalKill: (id: string) => killMock(id),
}))

import { RailTerminalPanel } from '../main-window/shell/panels/RailTerminalPanel'

/** 触发一次后端输出事件，等下一帧画完 */
async function feed(id: string, text: string) {
  const list = listeners.get('rail-terminal-data') ?? []
  // 后端发的是 base64 字节；这里按同样协议编码，顺带验一遍解码路径
  const bytes = new TextEncoder().encode(text)
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  const data = btoa(bin)
  for (const h of list) h({ id, data })
  await new Promise(r => requestAnimationFrame(() => r(null)))
}

const t = (key: string) => key

/**
 * 等会话真正就绪。
 *
 * 不能只等 `spawnMock` 被调用——那只是「命令发出去了」，promise 还没 resolve，
 * `sessionRef.current` 仍是 null，此刻派发按键会被 `if (!id) return` 吃掉。
 * 就绪的标志是顶栏出现后端返回的 shell 名：它与 `sessionRef.current = id`
 * 在同一个同步块里赋值，React 提交时两者必然都已落。
 * （2026-11-25 实测：`可打印字符直通` 偶发失败就是这个竞态。）
 */
async function waitForLive() {
  await screen.findByText('pwsh')
}

/**
 * 前后端 IPC 形状契约。
 *
 * 这条钉的是一个**运行期才炸**的坑：Tauri v2 对「单结构体参数」的命令要求 payload
 * 带一个与参数同名的键（`{ "args": {...} }`），而本仓前端一律平铺传键。
 * `rail_terminal_spawn` 第一版收成 `args: RailTerminalSpawnArgs`，前端平铺传
 * `{ cwd, cols, rows }` → 一开面板就报
 * `Invalid args 'args' ... command rail_terminal_spawn missing required key args`。
 * tsc 与 clippy 全绿——两边各自看都合法，只有真跑起来才错。
 * 所以这里直接读 Rust 源码断言签名形状，别让谁再把它收回去。
 */
describe('IPC 形状契约（rail_terminal_spawn 平铺参数）', () => {
  // 从 frontend/src/test/ 上三级到仓库根，再进 src-tauri
  const rust = read('../../../src-tauri/src/commands/rail_terminal.rs')

  it('spawn 不收成单结构体参数', () => {
    // 签名必须是 (app, cwd, cols, rows)，不是 (app, args: XxxArgs)
    expect(rust).toMatch(
      /pub fn rail_terminal_spawn\(\s*app: AppHandle,\s*cwd: Option<String>,\s*cols: Option<u16>,\s*rows: Option<u16>,/,
    )
    expect(rust).not.toContain('struct RailTerminalSpawnArgs')
  })

  it('前端平铺传键，与签名逐一对上', () => {
    expect(apiSrc).toContain(
      "invoke<{ id: string; shell: string; cwd: string; cols: number; rows: number }>(",
    )
    expect(apiSrc).toContain("'rail_terminal_spawn',")
    expect(apiSrc).toContain('{ cwd, cols, rows }')
  })

  it('rail_git_commit 同样平铺（同一个坑）', () => {
    const gitRs = read('../../../src-tauri/src/commands/rail_git.rs')
    expect(gitRs).toMatch(/pub fn rail_git_commit\(message: String, staged_only: bool\)/)
    expect(gitRs).not.toContain('struct RailGitCommitArgs')
  })
})

beforeEach(() => {
  listeners.clear()
  vi.clearAllMocks()
})

afterEach(() => {
  cleanup()
  listeners.clear()
})

describe('RailTerminalPanel 启动', () => {
  it('spawn 一次，参数带实测出的 cols/rows', async () => {
    render(<RailTerminalPanel t={t} />)
    await waitFor(() => expect(spawnMock).toHaveBeenCalledTimes(1))
    // jsdom 量不到尺寸 → 前端回落默认值（不是 NaN，也不是 0）
    expect(spawnMock.mock.calls[0]).toEqual(['', 80, 24])
  })

  it('显示后端返回的 shell 与目录', async () => {
    render(<RailTerminalPanel t={t} />)
    expect(await screen.findByText('pwsh')).toBeInTheDocument()
    expect(screen.getByTitle('D:\\work')).toBeInTheDocument()
  })

  it('spawn 失败时显示错误遮罩，不带 id 崩溃', async () => {
    spawnMock.mockRejectedValueOnce(new Error('目录不存在: D:\\nope'))
    render(<RailTerminalPanel t={t} />)
    expect(await screen.findByText('rail.termFailed')).toBeInTheDocument()
    expect(screen.getByText('目录不存在: D:\\nope')).toBeInTheDocument()
  })

  it('spawn 返回 null（通道未就绪）时按失败处理', async () => {
    spawnMock.mockResolvedValueOnce(null as unknown as RailTerminalSession)
    render(<RailTerminalPanel t={t} />)
    expect(await screen.findByText('rail.termFailed')).toBeInTheDocument()
    expect(screen.getByText('rail.gitIpcFailed')).toBeInTheDocument()
  })
})

describe('RailTerminalPanel 渲染', () => {
  it('输出事件把文本画进 DOM', async () => {
    render(<RailTerminalPanel t={t} />)
    await waitForLive()
    await feed('sess-1', 'hello terminal')
    await waitFor(() => expect(screen.getByText('hello terminal')).toBeInTheDocument())
  })

  it('ANSI 颜色变成一个带 color 的 span', async () => {
    render(<RailTerminalPanel t={t} />)
    await waitForLive()
    await feed('sess-1', '\x1b[31mred\x1b[0m')
    await waitFor(() => {
      const el = screen.getByText('red')
      // 31 → 索引 1 → CSS 变量 var(--term-1)
      expect(el.style.color).toBe('var(--term-1)')
    })
  })

  it('别的会话的事件不画进来', async () => {
    render(<RailTerminalPanel t={t} />)
    await waitForLive()
    await feed('other-session', 'not mine')
    expect(screen.queryByText('not mine')).not.toBeInTheDocument()
  })

  it('光标渲染成反色块', async () => {
    render(<RailTerminalPanel t={t} />)
    await waitForLive()
    await feed('sess-1', 'ab')
    await waitFor(() => {
      const cur = document.querySelector('.rail-term-cursor')
      expect(cur).not.toBeNull()
      expect(cur?.textContent).toBe(' ')
    })
  })

  it('换行滚动时顶行离开屏幕', async () => {
    render(<RailTerminalPanel t={t} />)
    await waitForLive()
    // 80×24：写 25 行，第 1 行应被顶出屏幕
    let text = ''
    for (let i = 1; i <= 25; i++) text += `line${i}\n`
    await feed('sess-1', text)
    await waitFor(() => {
      expect(screen.queryByText('line1')).not.toBeInTheDocument()
      expect(screen.getByText('line25')).toBeInTheDocument()
    })
  })

  it('退出事件切到「已结束」遮罩', async () => {
    render(<RailTerminalPanel t={t} />)
    await waitForLive()
    const list = listeners.get('rail-terminal-exit') ?? []
    for (const h of list) h({ id: 'sess-1', code: 0 })
    expect(await screen.findByText('rail.termExited')).toBeInTheDocument()
  })
})

describe('RailTerminalPanel 输入', () => {
  it('可打印字符直通', async () => {
    render(<RailTerminalPanel t={t} />)
    await waitForLive()
    const host = screen.getByRole('textbox')
    host.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true }))
    await waitFor(() => expect(writeMock).toHaveBeenCalledWith('sess-1', 'a'))
  })

  it('回车发 \\r', async () => {
    render(<RailTerminalPanel t={t} />)
    await waitForLive()
    const host = screen.getByRole('textbox')
    host.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    )
    await waitFor(() => expect(writeMock).toHaveBeenCalledWith('sess-1', '\r'))
  })

  it('Ctrl+C 发 \\x03', async () => {
    render(<RailTerminalPanel t={t} />)
    await waitForLive()
    const host = screen.getByRole('textbox')
    host.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'c',
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    )
    await waitFor(() => expect(writeMock).toHaveBeenCalledWith('sess-1', '\x03'))
  })

  it('不认识的键不写、不拦默认行为', async () => {
    render(<RailTerminalPanel t={t} />)
    await waitForLive()
    const host = screen.getByRole('textbox')
    const ev = new KeyboardEvent('keydown', { key: 'F1', bubbles: true, cancelable: true })
    host.dispatchEvent(ev)
    expect(writeMock).not.toHaveBeenCalled()
    expect(ev.defaultPrevented).toBe(false)
  })
})

describe('RailTerminalPanel 生命周期', () => {
  it('卸载时 kill 掉会话', async () => {
    const view = render(<RailTerminalPanel t={t} />)
    // 必须等会话真起来再卸载：sessionRef 还是 null 时卸载，cleanup 里没有 id 可 kill
    await waitForLive()
    view.unmount()
    await waitFor(() => expect(killMock).toHaveBeenCalledWith('sess-1'))
  })

  it('重启换一个新会话，旧会话被 kill', async () => {
    spawnMock.mockResolvedValueOnce(session('sess-1'))
    spawnMock.mockResolvedValue(session('sess-2'))
    render(<RailTerminalPanel t={t} />)
    await waitForLive()

    screen
      .getByText('rail.termRestart')
      .dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await waitFor(() => expect(spawnMock).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(killMock).toHaveBeenCalledWith('sess-1'))
    // 顶栏显示的 shell 仍是一个（第二个会话的），不会堆成两行
    await waitFor(() => expect(screen.getAllByText('pwsh').length).toBe(1))
  })

  it('spawn 途中卸载 → 起来的那条会话也要 kill（不留孤儿）', async () => {
    let release: (v: RailTerminalSession) => void = () => {}
    spawnMock.mockImplementationOnce(
      () =>
        new Promise<RailTerminalSession>(resolve => {
          release = resolve
        }),
    )
    const view = render(<RailTerminalPanel t={t} />)
    // 还没 resolve，先卸载
    view.unmount()
    release(session('sess-late'))
    await waitFor(() => expect(killMock).toHaveBeenCalledWith('sess-late'))
  })
})
