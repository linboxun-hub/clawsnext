/** Fold consecutive assistant rounds in persisted history (leader-identical semantics). */
export function foldAssistantHistory<
  T extends {
    role: string
    content: string
    kind?: 'progress'
    message_id?: string
    traceItems?: unknown[]
  },
>(messages: T[]): T[] {
  const out: T[] = []
  const seen = new Set<string>()
  for (const message of messages) {
    if (message.message_id && seen.has(message.message_id)) continue
    if (message.message_id) seen.add(message.message_id)
    const prev = out[out.length - 1]
    if (message.role === 'assistant' && prev?.role === 'assistant') {
      out[out.length - 1] = {
        ...prev,
        ...message,
        content: message.content.trim() ? message.content : prev.content,
        traceItems: [...(prev.traceItems ?? []), ...(message.traceItems ?? [])],
      }
    } else {
      out.push(message)
    }
  }
  // Pure tool rounds are trace data, not empty chat bubbles. Attach their trace
  // to the following assistant so the execution details remain available.
  return out.reduce<T[]>((result, message, index) => {
    const hasMedia = ['images', 'audio'].some(key => {
      const value = (message as Record<string, unknown>)[key]
      return Array.isArray(value) && value.length > 0
    })
    if (message.role === 'assistant' && !message.content.trim() && !hasMedia) {
      const next = out[index + 1]?.role === 'assistant' ? out[index + 1] : undefined
      if (next && message.traceItems?.length) {
        // Do not mutate the input history objects.
        const nextIndex = out.indexOf(next)
        out[nextIndex] = {
          ...next,
          traceItems: [...message.traceItems, ...(next.traceItems ?? [])],
        }
      } else if (message.traceItems?.length && result[result.length - 1]?.role === 'assistant') {
        const previous = result[result.length - 1]
        result[result.length - 1] = {
          ...previous,
          traceItems: [...(previous.traceItems ?? []), ...message.traceItems],
        }
      }
    } else result.push(message)
    return result
  }, [])
}

/** A presentation-only projection: retain receipt IDs in state for reconnect deduplication. */
export function composeAssistantReplies<
  T extends {
    id: string
    role: string
    content: string
    kind?: 'progress'
    message_id?: string
    reply_id?: string
    timestamp?: number
    traceItems?: unknown[]
    images?: string[]
    audio?: string[]
    /** 流式中（live）的空 assistant 隐去；已封口（done）的保留（见末尾 filter 注释） */
    runtime?: 'live' | 'done'
  },
>(messages: T[]): T[] {
  const out: T[] = []
  const seen = new Set<string>()
  for (const message of messages) {
    if (message.message_id && seen.has(message.message_id)) continue
    if (message.message_id) seen.add(message.message_id)
    const prev = out[out.length - 1]
    if (message.role === 'assistant' && prev?.role === 'assistant') {
      out[out.length - 1] = {
        ...prev,
        ...message,
        id: prev.id,
        timestamp: prev.timestamp ?? message.timestamp,
        content: [prev.content, message.content]
          .filter(text => text.trim())
          .map(text => text.replace(/^\n+|\n+$/g, ''))
          .join('\n\n'),
        traceItems: [...(prev.traceItems ?? []), ...(message.traceItems ?? [])],
        images: [...new Set([...(prev.images ?? []), ...(message.images ?? [])])],
        audio: [...new Set([...(prev.audio ?? []), ...(message.audio ?? [])])],
      }
    } else {
      out.push(message.reply_id ? { ...message, id: message.reply_id } : message)
    }
  }
  // Tool-only placeholders have their own activity line, never an empty chat bubble.
  // 空 content 的 assistant 只在**流式中**（runtime live）才隐去——那是还没收到
  // 首个 token 的气泡。已封口（runtime done）的空气泡必须保留：它是一轮真实
  // 执行的记录（meta 条的耗时/步数还在），隐掉等于让「上一轮回复凭空消失」，
  // 而恢复只能等一次历史重拉或下一次完成的 sid() 回退——2026-11-28 实测回归：
  // 完成事件丢失/只走 reasoning 通道时，回复仅靠 timeline 当着可见，用户一发
  // 消息 execution_started 清 timeline → 气泡回落空 content → 被这里整条过滤。
  // 历史消息（runtime 缺省）行为不变：fold 阶段已丢过一轮空 assistant。
  return out.filter(
    message =>
      message.role !== 'assistant' ||
      message.content.trim() ||
      message.images?.length ||
      message.audio?.length ||
      message.runtime === 'done',
  )
}

/** Keep subsequent output after a newly appended user message, without moving old text. */
export function continueReplyAfterUser<
  T extends {
    id: string
    role: string
    content: string
    reply_id?: string
    timestamp?: number
    runtime?: 'live' | 'done'
    streaming?: boolean
    images?: string[]
    audio?: string[]
    traceItems?: unknown[]
  },
>(messages: T[], draftId: string): T[] {
  const index = messages.findIndex(message => message.id === draftId)
  if (index < 0) return messages
  const user = messages
    .slice(index + 1)
    .reverse()
    .find(message => message.role === 'user')
  if (!user) return messages
  const draft = messages[index]
  const previousId = `${draftId}:before:${user.id}`
  const previous = messages.map(message => {
    if (message.id === draftId)
      return { ...message, id: previousId, runtime: 'done' as const, streaming: false }
    if (message.reply_id === draftId) return { ...message, reply_id: previousId }
    return message
  })
  return [
    ...previous,
    {
      ...draft,
      content: '',
      timestamp: user.timestamp ?? Date.now(),
      images: undefined,
      audio: undefined,
      traceItems: [],
    },
  ]
}

/**
 * 本回合的 live 气泡是否被 composed 列表隐去（空 content，见 composeAssistantReplies
 * 的过滤条件）——**过程流锚点是否失效**的判据。
 *
 * 失效形状（2026-11-29 正式版实测）：live 气泡空 content 时不在 composed 列表里，
 * ChatPanel 的 lastAssistantIdx（composed 末条 assistant）于是指向**上一条已封口的
 * 回复**。此时若把本回合的过程流 / turnSegments / toolParts / planData 挂给它，会把
 * 它的正文整个顶掉——用户看到上一个回复只剩 "Used 2 tools"、正文消失，本回合封口后
 * live 气泡出现它又"自己回来"。
 *
 * 返回 true = 锚点已失效，所有 isLastAssistant 消费点必须熄火（过程流改挂尾部插槽）。
 * 同时覆盖「用户执行中追加发送」：那时最后一条 raw 消息是 user，但**最后一条
 * assistant** 仍是本回合的 live 气泡，按 assistant 找就不会漏。
 */
export function isLiveTurnOwnerHidden<
  T extends {
    id: string
    role: string
    runtime?: 'live' | 'done'
    content?: string
    images?: string[]
    audio?: string[]
  },
>(records: T[], composed: T[]): boolean {
  let lastAssistantIndex = -1
  for (let i = records.length - 1; i >= 0; i--) {
    if (records[i].role === 'assistant') {
      lastAssistantIndex = i
      break
    }
  }
  if (lastAssistantIndex < 0) return false
  const owner = records[lastAssistantIndex]!
  if (owner.runtime !== 'live') return false
  if (composed.some(m => m.id === owner.id)) return false

  // composeAssistantReplies 合并连续 assistant 时保留首条 id。桌面发送会先建
  // 乐观气泡，execution_started 再建真正的 live 气泡；两者合并后 owner.id 已不在
  // composed 里，但正文可能已经可见。此时不能仅凭 id 判隐藏，否则本回合工具行会
  // 全部落到尾部，形成「四段正文 + 四行工具」的错位截图（2026-12-06 回归）。
  // 只向回检查同一 user 边界内的 live 气泡；遇到已封口回复即停止，避免把上一轮
  // 的正文当成本轮可见性证据。
  for (let i = lastAssistantIndex; i >= 0; i--) {
    const candidate = records[i]!
    if (candidate.role === 'user') break
    if (candidate.role !== 'assistant') continue
    if (candidate.runtime === 'done') break
    if (candidate.content?.trim() || candidate.images?.length || candidate.audio?.length) {
      return false
    }
  }
  return true
}
