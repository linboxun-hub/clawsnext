import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { ChatMessage, TimelineEntry } from '../core/types'

// ChatPanel 只在这里被测「思考行的回合级归属」：其余 UI（输入栏 / rail / 浮层）
// 不需要真实行为，全部由默认 stub 顶上。api 模块整块 mock 掉，避免 Tauri invoke。
// api wrapper 全量 stub：ChatPanel 挂载期会拉配置、历史、外部 Agent 列表等读数。
vi.mock('../main-window/lib/api', async importOriginal => {
  const actual = await importOriginal<Record<string, unknown>>()
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(actual)) {
    out[key] = typeof value === 'function' ? vi.fn(async () => undefined) : value
  }
  return out
})

// ChatPanel → PreviewOverlay → pdfjs-dist：pdf.mjs 在模块顶层读 DOMMatrix，
// jsdom 没有这个全局（与 preview-overlay-html.test.tsx 同一处理）。
vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, getDocument: vi.fn() }))
vi.mock('../core/bridge', () => ({
  listen: vi.fn(async () => () => {}),
  emit: vi.fn(async () => {}),
  invoke: vi.fn(async () => undefined),
}))
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(() => Promise.resolve(() => {})),
}))
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    onDragDropEvent: vi.fn(() => Promise.resolve(() => {})),
    setFocus: vi.fn(),
  }),
}))
vi.mock('@tauri-apps/api/core', () => ({
  convertFileSrc: (p: string) => p,
  invoke: vi.fn(async () => undefined),
}))
Object.defineProperty(window.Element.prototype, 'scrollTo', { value: () => {}, writable: true })

import { ChatPanel } from '../main-window/chat/ChatPanel'
import { ThemeProvider } from '../hooks/useTheme'

const START = 1_700_000_000_000

function userMsg(id: string): ChatMessage {
  return { id, role: 'user', content: '帮我测试一下', timestamp: START }
}

function assistantMsg(
  id: string,
  startedAtMs: number | undefined,
  durationMs?: number,
): ChatMessage {
  return {
    id,
    role: 'assistant',
    content: '好的',
    runtime: durationMs != null ? 'done' : 'live',
    timestamp: START,
    meta: { startedAtMs, durationMs },
  }
}

function liveEmptyAssistant(): ChatMessage {
  return { id: 'live', role: 'assistant', content: '', runtime: 'live', timestamp: START }
}

function toolEntry(status: 'running' | 'success'): TimelineEntry {
  return {
    id: 'tool-1',
    kind: 'tool_call',
    toolName: 'read_file',
    params: { path: 'README.md' },
    status,
    durationMs: status === 'success' ? 12 : 0,
    output: status === 'success' ? 'ok' : '',
  }
}

function renderPanel(props: {
  messages: ChatMessage[]
  turnMeta: { startedAtMs?: number; durationMs?: number } | null
  executionStage?: 'idle' | 'running' | 'finalizing'
  timeline?: TimelineEntry[]
}) {
  const defaults = {
    onSend: vi.fn(async () => ({ ok: true })),
    startupStats: { tools: 0, memories: 0 },
    pendingRefine: null,
    setPendingRefine: vi.fn(),
    lang: 'zh',
    t: (k: string) => k,
    relation: { userLabel: '你', assistantName: 'ClawsNext' },
    visionResolution: 'auto',
    setPreviewPath: vi.fn(),
    openUrl: vi.fn(),
    onShowExecTrace: vi.fn(),
    onApproveSecurity: vi.fn(),
    onRejectSecurity: vi.fn(),
    setLightboxUrl: vi.fn(),
  }
  return render(
    <ThemeProvider>
      {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
      <ChatPanel {...({ ...defaults, ...props } as any)} />
    </ThemeProvider>,
  )
}

describe('尾部思考行（挂消息流末尾，turn 级显隐）', () => {
  it('running + 未封口 → 行出现在消息流末尾，且球在行首', () => {
    const { container } = renderPanel({
      messages: [userMsg('u1'), assistantMsg('a1', START)],
      turnMeta: { startedAtMs: START },
      executionStage: 'running',
    })
    const slot = container.querySelector('.turn-tail-slot')
    expect(slot).toBeTruthy()
    const head = container.querySelector('.think-head')
    expect(head).toBeTruthy()
    expect(head!.firstElementChild?.tagName).toBe('CANVAS')
    expect(head!.firstElementChild?.classList.contains('think-orb')).toBe(true)
    expect(screen.queryByText('Thinking…')).toBeTruthy()
  })

  it('行不属于任何气泡：不在 .message-bubble 里', () => {
    const { container } = renderPanel({
      messages: [userMsg('u1'), assistantMsg('a1', START)],
      turnMeta: { startedAtMs: START },
      executionStage: 'running',
    })
    expect(container.querySelector('.message-bubble .think-row')).toBeNull()
    expect(container.querySelector('.chat-messages-inner > .turn-tail-slot')).toBeTruthy()
  })

  it('本轮已封口（turnMeta.durationMs 有值）→ 行不出现', () => {
    const { container } = renderPanel({
      messages: [userMsg('u1'), assistantMsg('a1', START, 4200)],
      turnMeta: { startedAtMs: START, durationMs: 4200 },
      executionStage: 'running',
    })
    expect(container.querySelector('.turn-tail-slot')).toBeNull()
  })

  it('finalizing：行不出现（状态行只描述 running）', () => {
    const { container } = renderPanel({
      messages: [userMsg('u1'), assistantMsg('a1', START)],
      turnMeta: { startedAtMs: START },
      executionStage: 'finalizing',
    })
    expect(container.querySelector('.turn-tail-slot')).toBeNull()
  })

  it('idle：行不出现', () => {
    const { container } = renderPanel({
      messages: [userMsg('u1'), assistantMsg('a1', START, 4200)],
      turnMeta: { startedAtMs: START, durationMs: 4200 },
      executionStage: 'idle',
    })
    expect(container.querySelector('.turn-tail-slot')).toBeNull()
  })

  it('发送空窗：只有 user 消息、没有任何 assistant 气泡 → 行照样出现', () => {
    // 这是 2026-11-22 的线上缺陷：球挂在气泡内，而 assistant-ui 会把空文本 part
    // 丢掉（fromThreadMessageLike: `if (!part.text.trim()) return null`），
    // content 为 '' 的流式气泡整条不渲染 → 行与球一起消失。
    const { container } = renderPanel({
      messages: [userMsg('u1')],
      turnMeta: { startedAtMs: START },
      executionStage: 'running',
    })
    expect(container.querySelector('.turn-tail-slot')).toBeTruthy()
    expect(screen.queryByText('Thinking…')).toBeTruthy()
  })

  it('turnMeta 还没有起点（老后端）→ 照样出行，不因缺起点而消失', () => {
    const { container } = renderPanel({
      messages: [userMsg('u1'), assistantMsg('a1', undefined)],
      turnMeta: null,
      executionStage: 'running',
    })
    expect(container.querySelector('.think-head')).toBeTruthy()
  })

  it('live 空气泡期间：运行中的工具调用实时出现在尾部', () => {
    const { container } = renderPanel({
      messages: [userMsg('u1'), liveEmptyAssistant()],
      turnMeta: { startedAtMs: START },
      executionStage: 'running',
      timeline: [toolEntry('running')],
    })
    const slot = container.querySelector('.turn-tail-slot')
    expect(slot?.querySelector('.rt-line.is-running')).toBeTruthy()
    expect(slot?.textContent).toContain('Reading')
    expect(slot?.textContent).toContain('README.md')
  })

  it('live 空气泡期间：已完成的工具调用也立即汇总，不等整轮结束', () => {
    const { container } = renderPanel({
      messages: [userMsg('u1'), liveEmptyAssistant()],
      turnMeta: { startedAtMs: START },
      executionStage: 'running',
      timeline: [toolEntry('success')],
    })
    const slot = container.querySelector('.turn-tail-slot')
    expect(slot?.querySelector('.rt-line-head')).toBeTruthy()
    expect(slot?.textContent).toContain('Read 1 file')
  })

  it('乐观气泡与 live 气泡合并后，工具行仍按 timeline 交错', () => {
    const timeline: TimelineEntry[] = [
      { id: 'text-1', kind: 'text', text: '第一段' },
      { ...toolEntry('success'), id: 'tool-1' },
      { id: 'text-2', kind: 'text', text: '第二段' },
      {
        ...toolEntry('success'),
        id: 'tool-2',
        toolName: 'run_command',
        params: { command: 'npm test' },
      },
    ]
    const { container } = renderPanel({
      messages: [
        userMsg('u1'),
        liveEmptyAssistant(),
        { ...liveEmptyAssistant(), id: 'live-owner', content: '第一段\n\n第二段' },
      ],
      turnMeta: { startedAtMs: START },
      executionStage: 'running',
      timeline,
    })
    expect(container.querySelector('.turn-tail-tools')).toBeNull()
    const content = container.querySelector('.message-content.assistant')
    const firstText = content?.querySelectorAll('.turn-seg-inter')[0]
    const secondText = content?.querySelectorAll('.turn-seg-inter')[1]
    const tools = content?.querySelectorAll('.rt-seg')
    expect(firstText).toBeTruthy()
    expect(secondText).toBeTruthy()
    expect(tools).toHaveLength(2)
    expect(
      firstText!.compareDocumentPosition(tools![0]!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(
      tools![0]!.compareDocumentPosition(secondText!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(
      secondText!.compareDocumentPosition(tools![1]!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })
})
