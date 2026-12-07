import { describe, expect, it } from 'vitest'
import { buildTurnSegments } from '../assistant/convertChatMessage'
import type { TimelineEntry } from '../core/types'

function entry(partial: Partial<TimelineEntry> & Pick<TimelineEntry, 'kind'>): TimelineEntry {
  return { id: partial.id ?? Math.random().toString(36).slice(2), ...partial } as TimelineEntry
}

describe('buildTurnSegments（交错流）', () => {
  it('thinking 不进正文，task / reminder 也跳过', () => {
    const segs = buildTurnSegments([
      entry({ kind: 'thinking', text: '内部推理' }),
      entry({ kind: 'task', text: '后台任务' }),
      entry({ kind: 'reminder', text: '提醒' }),
      entry({ kind: 'text', text: '结论' }),
    ])
    expect(segs).toHaveLength(1)
    expect(segs[0]).toMatchObject({ kind: 'text', text: '结论' })
  })

  it('相邻 tool_call 合成一段，文本把它断开', () => {
    const segs = buildTurnSegments([
      entry({ kind: 'tool_call', toolName: 'read_file', status: 'success', output: 'ok' }),
      entry({ kind: 'tool_call', toolName: 'run_command', status: 'success', output: 'ok' }),
      entry({ kind: 'text', text: '中间结论' }),
      entry({ kind: 'tool_call', toolName: 'edit_file', status: 'running' }),
    ])
    expect(segs.map(s => s.kind)).toEqual(['tools', 'text', 'tools'])
    expect(segs[0]).toMatchObject({ kind: 'tools' })
    expect((segs[0] as { parts: unknown[] }).parts).toHaveLength(2)
    expect((segs[2] as { parts: { status: string }[] }).parts[0]!.status).toBe('running')
  })

  it('连续 text 合并成一段', () => {
    const segs = buildTurnSegments([
      entry({ kind: 'text', text: 'a' }),
      entry({ kind: 'text', text: 'b' }),
    ])
    expect(segs).toHaveLength(1)
    expect(segs[0]).toMatchObject({ kind: 'text', text: 'ab' })
  })

  it('审批挂到最后一个工具段的同名调用上', () => {
    const segs = buildTurnSegments(
      [
        entry({ kind: 'tool_call', toolName: 'run_command', status: 'running' }),
        entry({ kind: 'tool_call', toolName: 'write_file', status: 'running' }),
      ],
      { tool: 'write_file', risk: 'high', reason: '写文件', actionId: 'act-1' } as never,
    )
    const parts = (segs[0] as { parts: { toolName: string; approval?: { id: string } }[] }).parts
    expect(parts[0]!.approval).toBeUndefined()
    expect(parts[1]!.approval?.id).toBe('act-1')
  })
})
