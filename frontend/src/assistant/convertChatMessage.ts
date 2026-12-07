/**
 * convertChatMessage — 把 App 自己的 ChatMessage 映射成 assistant-ui 的
 * ThreadMessageLike，供 useExternalStoreRuntime 驱动线程渲染。
 *
 * 原则：
 * - **不改数据**：ChatMessage 仍是唯一权威（useSession 持有、useEvents 增量写）。
 *   runtime 只读，不接管 send / cancel / edit。
 * - 原文整段塞 `metadata.custom.chat`，消息行渲染器仍按原对象画（图片、引用 chip、
 *   评分、回溯、refine 折叠等 300 行 JSX 一行不改）。runtime 的 parts 只放正文，
 *   给 Text part 用；refine 角色降级成 assistant —— ThreadMessageLike 只认
 *   user / assistant / system 三种角色。
 * - id 原样保留：ThreadPrimitive.Messages 按 id 反查原数组，索引只用于折叠判断。
 */
import type { ThreadMessageLike } from '@assistant-ui/react'
import type { ChatMessage, SecurityCheck, TimelineEntry } from '../core/types'

export function convertChatMessage(m: ChatMessage): ThreadMessageLike {
  const role =
    m.role === 'user' ? 'user' : m.role === 'system' ? 'system' : 'assistant'

  return {
    id: m.id,
    role,
    createdAt: new Date(m.timestamp),
    content: [{ type: 'text', text: m.content ?? '' }],
    metadata: {
      custom: {
        /** 原始消息对象：渲染器按它决定 refine / 系统提示 / 动作按钮 */
        chat: m,
        /** 原始角色（'refine' 在这一层已丢失，渲染器要靠它区分） */
        originalRole: m.role,
      },
    },
  }
}

type ContentPart = Exclude<ThreadMessageLike['content'], string>[number]

/**
 * 当前回合的工具调用 → assistant-ui 的 tool-call part。
 *
 * 数据源仍是 useEvents 写的 timeline（唯一权威），这里只做形状转换：
 * - 无 result 的 tool-call part = running（渲染成 spinner）
 * - status='success' → result 有值（渲染成 ✓）
 * - status='error' → result + isError（渲染成 ✕）
 * 这些 part 挂在最后一条 assistant 消息上，渲染侧从 message.parts 读，
 * 后续接 assistant-ui 的 Tool UI / 审批卡都走同一条通道。
 */
export function timelineToToolParts(timeline: readonly TimelineEntry[]): ContentPart[] {
  return timeline
    .filter(e => e.kind === 'tool_call')
    .map(e => {
      const args =
        e.params && typeof e.params === 'object' && !Array.isArray(e.params)
          ? (e.params as Record<string, unknown>)
          : {}
      const part: Record<string, unknown> = {
        type: 'tool-call',
        toolCallId: e.id,
        toolName: e.toolName || 'tool',
        args,
        argsText: '',
      }
      if (e.status === 'success') part.result = e.output ?? ''
      if (e.status === 'error') {
        part.result = e.output ?? ''
        part.isError = true
      }
      return part as ContentPart
    })
}

/**
 * 把待审批的 security_check 挂到对应工具的 tool-call part 上。
 *
 * 按 toolName 从后往前找（同名工具可能有多次调用，正在等的这次是最后一次），
 * 找不到就挂到最后一个 tool-call —— 审批必须有一个可点的落点，不能因为
 * 名称对不上就静默丢掉。
 */
export function attachSecurityApproval(
  parts: readonly ContentPart[],
  security: SecurityCheck | null | undefined,
): ContentPart[] {
  if (!security || parts.length === 0) return [...parts]
  let hit = -1
  for (let i = parts.length - 1; i >= 0; i--) {
    if ((parts[i] as { toolName?: string }).toolName === security.tool) {
      hit = i
      break
    }
  }
  if (hit < 0) hit = parts.length - 1
  return parts.map((p, i) =>
    i === hit
      ? ({
          ...p,
          approval: {
            id: security.actionId,
            reason: security.reason,
          },
        } as ContentPart)
      : p,
  )
}

/* ═══════════════════════════════════════════════════════════════
   TurnSegment —— 当前回合的「交错流」段落（StatG 口径）

   时间线上相邻的 tool_call 合成一段（渲染成一行摘要，行内随调用累积变化）；
   text 段就是中间结论 / 最终答复，按到达顺序夹在工具段之间。
   thinking 不进正文（由尾部思考行承担），task / reminder 另行处理。
   ═══════════════════════════════════════════════════════════════ */

export interface TurnToolPart {
  toolCallId: string
  toolName: string
  args: Record<string, unknown>
  result?: string
  isError?: boolean
  status: 'running' | 'success' | 'error'
  approval?: { id: string; reason: string; approved?: boolean }
}

export type TurnSegment =
  | { kind: 'text'; id: string; text: string }
  | { kind: 'tools'; id: string; parts: TurnToolPart[] }

function entryToToolPart(e: TimelineEntry): TurnToolPart {
  const args =
    e.params && typeof e.params === 'object' && !Array.isArray(e.params)
      ? (e.params as Record<string, unknown>)
      : {}
  const status = e.status === 'success' ? 'success' : e.status === 'error' ? 'error' : 'running'
  const part: TurnToolPart = {
    toolCallId: e.id,
    toolName: e.toolName || 'tool',
    args,
    status,
  }
  if (status !== 'running') part.result = e.output ?? ''
  if (status === 'error') part.isError = true
  return part
}

export function buildTurnSegments(
  timeline: readonly TimelineEntry[],
  security?: SecurityCheck | null,
): TurnSegment[] {
  const segs: TurnSegment[] = []
  for (const e of timeline) {
    if (e.kind === 'thinking' || e.kind === 'task' || e.kind === 'reminder') continue
    if (e.kind === 'text') {
      const text = e.text ?? ''
      if (!text.trim()) continue
      const last = segs[segs.length - 1]
      if (last?.kind === 'text') last.text += text
      else segs.push({ kind: 'text', id: `seg-t-${segs.length}`, text })
      continue
    }
    if (e.kind === 'tool_call') {
      const part = entryToToolPart(e)
      const last = segs[segs.length - 1]
      if (last?.kind === 'tools') last.parts.push(part)
      else segs.push({ kind: 'tools', id: `seg-x-${segs.length}`, parts: [part] })
    }
  }
  // 审批挂到最后一个工具段里同名（或最后一个）调用上：审批必须有点击落点
  if (security) {
    for (let i = segs.length - 1; i >= 0; i--) {
      const seg = segs[i]!
      if (seg.kind !== 'tools') continue
      let hit = -1
      for (let j = seg.parts.length - 1; j >= 0; j--) {
        if (seg.parts[j]!.toolName === security.tool) {
          hit = j
          break
        }
      }
      if (hit < 0) hit = seg.parts.length - 1
      seg.parts[hit] = {
        ...seg.parts[hit]!,
        approval: { id: security.actionId, reason: security.reason },
      }
      break
    }
  }
  return segs
}
