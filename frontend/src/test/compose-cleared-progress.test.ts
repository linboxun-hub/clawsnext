import { describe, expect, it } from 'vitest'
import {
  composeAssistantReplies,
  foldAssistantHistory,
  isLiveTurnOwnerHidden,
} from '../core/progressMessages'
import type { ChatMessage } from '../core/types'

// 对齐改造后的展示层契约：无 progress 收据机制，历史/实时统一「连续 assistant 合并 +
// 最终回复覆盖」。本文件承接原 compose-cleared-progress 与 workflow-reply-bubble 的
// 展示断言（机制组件删除后，单气泡渲染由 ChatPanel 既有逻辑保证）。

const history: ChatMessage[] = [
  { id: 'user', role: 'user', content: '完成临时文件任务。', timestamp: 1 },
  { id: 'a1', role: 'assistant', content: '先检查文件。', timestamp: 2 },
  { id: 'a2', role: 'assistant', content: '正在验证结果。', timestamp: 3 },
  { id: 'a3', role: 'assistant', content: '任务已完成。', timestamp: 4, runtime: 'done' },
]

describe('single workflow reply (leader-aligned)', () => {
  it('history folds consecutive assistant rounds into one reply', () => {
    const folded = foldAssistantHistory(history)
    expect(folded.map(m => m.content)).toEqual(['完成临时文件任务。', '任务已完成。'])
    const visible = composeAssistantReplies(folded)
    expect(visible.map(m => m.content)).toEqual(['完成临时文件任务。', '任务已完成。'])
    expect(visible).toHaveLength(2)
  })
  it('compose is idempotent on folded history', () => {
    const folded = foldAssistantHistory(history)
    const visible = composeAssistantReplies(folded)
    expect(composeAssistantReplies(visible)).toEqual(visible)
  })
})

// 2026-11-28 回归：完成事件丢失 / 只走 reasoning 通道时，已封口的回复气泡
// content 为空、仅靠 timeline 当着可见；用户一发消息 execution_started 清
// timeline → 气泡回落空 content。若组合层把空 assistant 一律过滤，上一轮
// 回复会从消息流里整条消失，只能等一次历史重拉才恢复。
describe('sealed empty assistant bubble survives compose', () => {
  it('keeps a runtime=done assistant with empty content', () => {
    const list: ChatMessage[] = [
      { id: 'u', role: 'user', content: '问', timestamp: 1 },
      { id: 'a', role: 'assistant', content: '', timestamp: 2, runtime: 'done' },
    ]
    const visible = composeAssistantReplies(list)
    expect(visible.map(m => m.id)).toEqual(['u', 'a'])
  })
  it('still drops a runtime=live assistant with empty content', () => {
    const list: ChatMessage[] = [
      { id: 'u', role: 'user', content: '问', timestamp: 1 },
      { id: 'a', role: 'assistant', content: '', timestamp: 2, runtime: 'live' },
    ]
    expect(composeAssistantReplies(list)).toHaveLength(1)
  })
  it('keeps history (runtime-less) empty assistant behavior unchanged: dropped', () => {
    const list: ChatMessage[] = [
      { id: 'u', role: 'user', content: '问', timestamp: 1 },
      { id: 'a', role: 'assistant', content: '', timestamp: 2 },
    ]
    expect(composeAssistantReplies(list)).toHaveLength(1)
  })
})

// ── 过程流锚点失效判定（2026-11-29「上一个回复消失」回归）──────────────
//
// 失效形状：空 content 的 live 气泡被 composeAssistantReplies 隐去后，
// composed 列表的「最后一条 assistant」变成上一条已封口的回复。ChatPanel 若把
// 本回合的过程流 / turnSegments / toolParts 挂给它，它的正文会被整个顶掉
// （实测：上一个回复只剩 "Used 2 tools"，本回合封口后又自己回来）。
// isLiveTurnOwnerHidden 就是「锚点已失效」的判据：为 true 时所有
// isLastAssistant 消费点必须熄火。

describe('isLiveTurnOwnerHidden: process-stream anchor validity', () => {
  const sealed: ChatMessage = {
    id: 'a-prev',
    role: 'assistant',
    content: '上一轮的正式回复，很长。',
    timestamp: 2,
    runtime: 'done',
  }

  it('live bubble with empty content is hidden → anchor invalid', () => {
    const records: ChatMessage[] = [
      { id: 'u1', role: 'user', content: '第一问', timestamp: 1 },
      sealed,
      { id: 'u2', role: 'user', content: '第二问', timestamp: 3 },
      { id: 'a-live', role: 'assistant', content: '', timestamp: 4, runtime: 'live' },
    ]
    const composed = composeAssistantReplies(records)
    expect(composed.some(m => m.id === 'a-live')).toBe(false)
    // 末条 assistant 已是上一条封口回复 → 锚点失效，必须熄火
    expect(isLiveTurnOwnerHidden(records, composed)).toBe(true)
  })

  it('live bubble with text is visible → anchor valid (fragment owns the stream)', () => {
    const records: ChatMessage[] = [
      sealed,
      { id: 'u2', role: 'user', content: '第二问', timestamp: 3 },
      { id: 'a-live', role: 'assistant', content: '正在想', timestamp: 4, runtime: 'live' },
    ]
    const composed = composeAssistantReplies(records)
    expect(composed.some(m => m.id === 'a-live')).toBe(true)
    expect(isLiveTurnOwnerHidden(records, composed)).toBe(false)
  })

  it('merged optimistic + live owner keeps the stream anchor when text is visible', () => {
    const records: ChatMessage[] = [
      { id: 'u2', role: 'user', content: '第二问', timestamp: 3 },
      { id: 'a-optimistic', role: 'assistant', content: '', timestamp: 4, runtime: 'live' },
      { id: 'a-live', role: 'assistant', content: '正在流式输出', timestamp: 5, runtime: 'live' },
    ]
    const composed = composeAssistantReplies(records)
    // compose 保留首条 assistant 的 id；live owner 已被折叠进同一条可见气泡。
    expect(composed).toHaveLength(2)
    expect(composed[1]?.id).toBe('a-optimistic')
    expect(isLiveTurnOwnerHidden(records, composed)).toBe(false)
  })

  it('merged optimistic + live owner stays hidden while the whole bubble is empty', () => {
    const records: ChatMessage[] = [
      { id: 'u2', role: 'user', content: '第二问', timestamp: 3 },
      { id: 'a-optimistic', role: 'assistant', content: '', timestamp: 4, runtime: 'live' },
      { id: 'a-live', role: 'assistant', content: '', timestamp: 5, runtime: 'live' },
    ]
    const composed = composeAssistantReplies(records)
    expect(composed.some(m => m.id === 'a-live')).toBe(false)
    expect(isLiveTurnOwnerHidden(records, composed)).toBe(true)
  })

  it('turn sealed (last assistant is done) → anchor valid', () => {
    const records: ChatMessage[] = [
      { id: 'u1', role: 'user', content: '第一问', timestamp: 1 },
      sealed,
    ]
    expect(isLiveTurnOwnerHidden(records, composeAssistantReplies(records))).toBe(false)
  })

  it('append mid-turn (last raw message is user) still detects the hidden live owner', () => {
    // 执行中追加发送：raw 末条变成 user，但最后一条 assistant 仍是本回合 live 气泡。
    // 按 assistant 找（而不是「raw 末条」）才不会漏判——漏判的后果就是上一个
    // 回复被顶掉。
    const records: ChatMessage[] = [
      sealed,
      { id: 'a-live', role: 'assistant', content: '', timestamp: 3, runtime: 'live' },
      { id: 'u-append', role: 'user', content: '追加一句', timestamp: 4 },
    ]
    const composed = composeAssistantReplies(records)
    expect(composed.some(m => m.id === 'a-live')).toBe(false)
    expect(isLiveTurnOwnerHidden(records, composed)).toBe(true)
  })

  it('no live bubble at all (between turns) → anchor valid', () => {
    const records: ChatMessage[] = [
      { id: 'u1', role: 'user', content: '问', timestamp: 1 },
      { id: 'a1', role: 'assistant', content: '答', timestamp: 2 },
    ]
    expect(isLiveTurnOwnerHidden(records, composeAssistantReplies(records))).toBe(false)
  })
})
