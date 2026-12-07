/**
 * convertChatMessage 契约（assistant-ui 接入层）。
 *
 * runtime 只读现有 ChatMessage：id 必须原样保留（ThreadPrimitive.Messages
 * 按 id 反查原数组），refine 角色必须降级成 assistant（ThreadMessageLike
 * 只认 user / assistant / system），原对象要挂在 metadata.custom.chat 上，
 * 消息行渲染器仍靠它画图片 / 引用 chip / 动作按钮。
 */
import { describe, expect, it } from 'vitest'
import {
  attachSecurityApproval,
  convertChatMessage,
  timelineToToolParts,
} from './convertChatMessage'
import type { ChatMessage, SecurityCheck, TimelineEntry } from '../core/types'

const base: Omit<ChatMessage, 'role'> = {
  id: 'm-1',
  content: 'hello',
  timestamp: 1_700_000_000_000,
}

describe('convertChatMessage', () => {
  it('user / assistant / system 原样映射', () => {
    expect(convertChatMessage({ ...base, role: 'user' }).role).toBe('user')
    expect(convertChatMessage({ ...base, role: 'assistant' }).role).toBe('assistant')
    expect(convertChatMessage({ ...base, role: 'system' }).role).toBe('system')
  })

  it('refine 降级成 assistant，但原始角色保留在 custom 里', () => {
    const out = convertChatMessage({ ...base, role: 'refine' })
    expect(out.role).toBe('assistant')
    const custom = out.metadata?.custom as { chat: ChatMessage; originalRole: string }
    expect(custom.originalRole).toBe('refine')
    expect(custom.chat.role).toBe('refine')
  })

  it('id、正文、时间与附件对象都不丢', () => {
    const msg: ChatMessage = {
      ...base,
      id: 'm-2',
      role: 'user',
      content: '带图',
      images: ['data:image/png;base64,xxxx'],
    }
    const out = convertChatMessage(msg)
    expect(out.id).toBe('m-2')
    expect(out.createdAt?.getTime()).toBe(msg.timestamp)
    expect(out.content).toEqual([{ type: 'text', text: '带图' }])
    expect((out.metadata?.custom as { chat: ChatMessage }).chat.images).toEqual(msg.images)
  })

  it('空正文不抛错（只有图片的 user 消息）', () => {
    const out = convertChatMessage({ ...base, role: 'user', content: '' })
    expect(out.content).toEqual([{ type: 'text', text: '' }])
  })
})

const entry = (over: Partial<TimelineEntry>): TimelineEntry => ({
  id: 't1',
  kind: 'tool_call',
  toolName: 'read_file',
  params: { path: 'src/a.ts' },
  ...over,
})

describe('timelineToToolParts', () => {
  it('只取 tool_call，其它过程行忽略', () => {
    const parts = timelineToToolParts([
      entry({ id: 'a' }),
      { id: 'b', kind: 'thinking', text: '思考' },
      { id: 'c', kind: 'text', text: '正文' },
    ])
    expect(parts).toHaveLength(1)
    expect(parts[0]).toMatchObject({ type: 'tool-call', toolCallId: 'a', toolName: 'read_file' })
  })

  it('running：没有 result（渲染成 spinner）', () => {
    const [p] = timelineToToolParts([entry({ status: 'running' })])
    expect(p).toMatchObject({ type: 'tool-call', args: { path: 'src/a.ts' } })
    expect('result' in p).toBe(false)
    expect('isError' in p).toBe(false)
  })

  it('success：result = 输出', () => {
    const [p] = timelineToToolParts([entry({ status: 'success', output: 'ok' })])
    expect(p).toMatchObject({ result: 'ok' })
    expect('isError' in p).toBe(false)
  })

  it('error：result + isError', () => {
    const [p] = timelineToToolParts([entry({ status: 'error', output: 'boom' })])
    expect(p).toMatchObject({ result: 'boom', isError: true })
  })

  it('params 不是对象时回落空对象，不把数组/字符串塞进 args', () => {
    const [p] = timelineToToolParts([entry({ params: ['x'] })])
    expect(p).toMatchObject({ args: {} })
  })
})

describe('attachSecurityApproval', () => {
  const sec = (tool: string): SecurityCheck => ({
    actionId: 'act-1',
    tool,
    params: '{}',
    risk: 'high',
    reason: '删除不可恢复',
  })

  it('按 toolName 匹配，且取最后一次同名调用', () => {
    const parts = timelineToToolParts([
      entry({ id: 'a', toolName: 'delete', status: 'success', output: 'ok' }),
      entry({ id: 'b', toolName: 'read_file' }),
      entry({ id: 'c', toolName: 'delete' }),
    ])
    const out = attachSecurityApproval(parts, sec('delete'))
    expect((out[0] as { approval?: unknown }).approval).toBeUndefined()
    expect((out[1] as { approval?: unknown }).approval).toBeUndefined()
    expect(out[2]).toMatchObject({
      approval: { id: 'act-1', reason: '删除不可恢复' },
    })
  })

  it('没有同名调用时挂到最后一条，审批不落空', () => {
    const parts = timelineToToolParts([
      entry({ id: 'a', toolName: 'read_file' }),
      entry({ id: 'b', toolName: 'web_search' }),
    ])
    const out = attachSecurityApproval(parts, sec('system_shell'))
    expect(out[1]).toMatchObject({ approval: { id: 'act-1' } })
  })

  it('无 security / 空数组：原样返回', () => {
    const parts = timelineToToolParts([entry({ id: 'a' })])
    expect(attachSecurityApproval(parts, null)).toEqual(parts)
    expect(attachSecurityApproval([], sec('x'))).toEqual([])
  })
})
