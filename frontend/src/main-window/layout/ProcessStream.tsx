import { useEffect, useMemo, useRef, useState } from 'react'
import type { TimelineEntry } from '../../core/types'
import { useLanguage } from '../../locales'
import { ThinkingOrb } from './ThinkingOrb'

/**
 * 过程流（StatG 式行式过程流）
 *
 * 取代原先浮在消息流之外的「思考卡片」：过程行 / 任务行 / 合计行 / 常驻状态行
 * 全部落在消息流里，裸文字、无边框无底色块，只有末尾一个 ›。
 *
 * 视觉规格来源：StatG 的 design_preview/index_animated.html（.ix-* / .think-* / .tt-*），
 * 类名换成 ps-* 前缀以免与 Nuphus 自身样式相撞，令牌直接用 Nuphus 的语义层
 * （--fg-1..4 / --accent / --line-1），因此三套主题自动跟随。
 */

// ── 工具分类桶 ────────────────────────────────────────────────────────────
// 工具名有两套命名：文件类工具在 Rust 注册时是 PascalCase（Read / ListDir /
// Write / Edit …，见 src/tools/definitions/file.rs），其余是 snake_case
// （system_shell / web_search / desktop_click …）。两套都收，否则分类全落 other。
const READ_TOOLS = new Set([
  'read_file', 'list_dir', 'file_info', 'diff_file', 'glob', 'grep', 'files_info',
  'Read', 'ListDir', 'FilesInfo', 'Diff', 'Glob', 'Grep',
])
const CREATE_TOOLS = new Set([
  'write_file', 'create_dir', 'copy', 'rename', 'delete', 'remove_dir',
  'Write', 'CreateDir', 'Copy', 'Rename', 'Delete', 'RemoveDir',
])
const EDIT_TOOLS = new Set(['edit_file', 'append_file', 'Edit', 'Append'])
const CMD_TOOLS = new Set(['system_shell', 'run_command', 'system_info', 'system_sleep'])
const WEB_TOOLS = new Set([
  'web_search', 'fetch_url', 'http_request', 'web_extract', 'browser_read', 'browser_navigate',
])
const SCREEN_TOOLS = new Set(['screenshot', 'read_screen', 'desktop_vision'])
const DESKTOP_TOOLS = new Set([
  'desktop_click', 'desktop_type', 'desktop_key', 'desktop_hotkey', 'desktop_scroll',
  'desktop_mouse_drag', 'desktop_window_split', 'desktop_input', 'desktop_mouse',
  'desktop_find_text', 'desktop_find_color', 'desktop_find_image',
])
const MEM_TOOLS = new Set([
  'memory_recent', 'memory_search', 'memory_session_context', 'memory_stats',
  'recall_memory', 'save_memory', 'leader_memory_update', 'workflow_memory_update',
])
const APP_TOOLS = new Set(['open_app'])
const KILL_TOOLS = new Set(['process_kill'])

type Bucket =
  | 'create' | 'edit' | 'cmd' | 'read' | 'search' | 'web'
  | 'screen' | 'desktop' | 'app' | 'kill' | 'mem' | 'other'

function bucketOf(name: string): Bucket {
  if (CREATE_TOOLS.has(name)) return 'create'
  if (EDIT_TOOLS.has(name)) return 'edit'
  if (CMD_TOOLS.has(name)) return 'cmd'
  if (READ_TOOLS.has(name)) return 'read'
  if (name === 'search_files') return 'search'
  if (WEB_TOOLS.has(name)) return 'web'
  if (SCREEN_TOOLS.has(name)) return 'screen'
  if (DESKTOP_TOOLS.has(name)) return 'desktop'
  if (APP_TOOLS.has(name)) return 'app'
  if (KILL_TOOLS.has(name)) return 'kill'
  if (MEM_TOOLS.has(name)) return 'mem'
  return 'other'
}

/** 英文动词摘要（Claude Code 风格）：Read N files / Ran N commands / … */
function summarize(calls: TimelineEntry[]): string {
  const b: Record<Bucket, number> = {
    create: 0, edit: 0, cmd: 0, read: 0, search: 0, web: 0,
    screen: 0, desktop: 0, app: 0, kill: 0, mem: 0, other: 0,
  }
  let failed = 0
  for (const c of calls) {
    const name = c.toolName || ''
    b[bucketOf(name)] += 1
    if (c.status === 'error') failed += 1
  }
  const parts: string[] = []
  const push = (text: string) => {
    if (text) parts.push(text + (failed ? ` (${failed} failed)` : ''))
  }
  if (b.create) push(b.create === 1 ? 'Created a file' : `Created ${b.create} files`)
  if (b.edit) push(b.edit === 1 ? 'Edited a file' : `Edited ${b.edit} files`)
  if (b.cmd) push(`Ran ${b.cmd} command${b.cmd === 1 ? '' : 's'}`)
  if (b.read) push(`Read ${b.read} file${b.read === 1 ? '' : 's'}`)
  if (b.search) push('Searched code')
  if (b.web) push(`Used the web ${b.web} time${b.web === 1 ? '' : 's'}`)
  if (b.screen) push('Viewed the screen')
  if (b.desktop) push('Operated the desktop')
  if (b.app) push(b.app === 1 ? 'Opened an app' : `Opened ${b.app} apps`)
  if (b.kill) push(`Stopped ${b.kill} process${b.kill === 1 ? '' : 'es'}`)
  if (b.mem) push(`Used ${b.mem} memory tools`)
  if (b.other) push(`Used ${b.other} tools`)
  if (!parts.length) return `Used ${calls.length} tools`
  return parts.join(', ')
}

// ── 阶段聚合：连续的工具调用归到一行（同一主结论阶段只保留一行统计）──────
interface Stage {
  calls: TimelineEntry[]
  thinking: string[]
}

function buildStages(timeline: TimelineEntry[]): { stages: Stage[]; orphan: string[] } {
  const stages: Stage[] = []
  const orphan: string[] = []
  let cur: Stage | null = null
  // 工具调用之前先到的推理文字先攒着：挂到后面第一个阶段上；
  // 若整段都没有工具调用，则作为独立推理行（不出英文摘要行 —— StatG 同款：
  // 「不再单独出 Thinking 行」）。
  let pending: string[] = []
  for (const e of timeline) {
    if (e.kind === 'tool_call') {
      if (!cur) {
        cur = { calls: [], thinking: pending }
        pending = []
        stages.push(cur)
      }
      cur.calls.push(e)
    } else if (e.kind === 'thinking') {
      const text = (e.text || '').trim()
      if (!text) continue
      if (cur) cur.thinking.push(text)
      else pending.push(text)
    }
  }
  return { stages, orphan: pending }
}

// ── 参数摘要：优先路径/URL，其次命令/查询 ─────────────────────────────────
const PATH_KEYS = ['path', 'file_path', 'original_path', 'image_path', 'url', 'source', 'destination', 'dir', 'folder']
const TEXT_KEYS = ['command', 'query', 'title', 'id', 'keywords', 'prompt']

function looksPathLike(v: string): boolean {
  if (v.length < 2 || v.length > 260 || v.includes('\n')) return false
  if (/^[a-zA-Z]:[\\/]/.test(v)) return true
  if (/^https?:\/\//i.test(v)) return true
  if (v.startsWith('/') || v.startsWith('~') || v.startsWith('./') || v.startsWith('../')) return true
  return v.includes('/') || v.includes('\\')
}

function callTarget(call: TimelineEntry): string {
  const params = call.params
  if (!params || typeof params !== 'object' || Array.isArray(params)) return ''
  const p = params as Record<string, unknown>
  for (const key of PATH_KEYS) {
    const v = p[key]
    if (typeof v === 'string' && looksPathLike(v)) return v.length > 90 ? v.slice(0, 90) + '…' : v
  }
  for (const key of TEXT_KEYS) {
    const v = p[key]
    if (typeof v === 'string' && v.trim()) return v.length > 90 ? v.slice(0, 90) + '…' : v
  }
  return ''
}

/** 推理文本：折叠头显示第一句（模型自己的概括），完整文字留在折叠区。 */
function firstSentence(s: string): string {
  const t = String(s || '').replace(/\s+/g, ' ').trim()
  const m = t.match(/^.*?[.!?。！？](?=\s|$)/)
  return (m ? m[0] : t).trim()
}

export interface ProcessStreamProps {
  timeline?: TimelineEntry[]
  toolCallCount?: number
  isThinking?: boolean
  completed?: boolean
  onExpand?: () => void
}

export function ProcessStream({
  timeline,
  toolCallCount,
  isThinking,
  completed,
  onExpand,
}: ProcessStreamProps) {
  const t = useLanguage().t
  const { stages, orphan } = useMemo(() => buildStages(timeline || []), [timeline])
  const tasks = useMemo(
    () => (timeline || []).filter(e => e.kind === 'task'),
    [timeline],
  )
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const [foldTotals, setFoldTotals] = useState(false)

  // 回合耗时：执行中从挂载时刻起算（组件随当前回合挂载），100ms 一跳。
  const [elapsedMs, setElapsedMs] = useState(0)
  useEffect(() => {
    if (!isThinking) return
    const t0 = performance.now()
    setElapsedMs(0)
    const id = setInterval(() => setElapsedMs(performance.now() - t0), 100)
    return () => clearInterval(id)
  }, [isThinking])

  const toggle = (k: string) => setOpen(prev => ({ ...prev, [k]: !prev[k] }))

  // 回合合计
  const totals = useMemo(() => {
    const calls = (timeline || []).filter(e => e.kind === 'tool_call')
    const b: Record<Bucket, number> = {
      create: 0, edit: 0, cmd: 0, read: 0, search: 0, web: 0,
      screen: 0, desktop: 0, app: 0, kill: 0, mem: 0, other: 0,
    }
    let failed = 0
    for (const c of calls) {
      b[bucketOf(c.toolName || '')] += 1
      if (c.status === 'error') failed += 1
    }
    return {
      batches: stages.length,
      calls: toolCallCount ?? calls.length,
      failed,
      commands: b.cmd,
      reads: b.read,
      files: b.create + b.edit,
      web: b.web,
    }
  }, [timeline, stages, toolCallCount])

  if (!stages.length && !tasks.length && !orphan.length) return null

  return (
    <div className="ps-stream">
      {/* 没有任何工具调用打头的推理文字：独立成行，不出英文摘要行 */}
      {orphan.map((txt, i) => (
        <div className="ps-text ps-text-row" key={`orphan-${i}`}>
          {firstSentence(txt)}
        </div>
      ))}
      {stages.map((s, i) => {
        const key = `s${i}`
        return (
          <div key={key} className={`ps-row${open[key] ? ' open' : ''}`}>
            <div className="ps-head" onClick={() => toggle(key)}>
              <span className="ps-t">{summarize(s.calls)}</span>
              <svg className="ps-chev" viewBox="0 0 10 10" aria-hidden="true">
                <path d="M3.6 2 6.6 5 3.6 8" />
              </svg>
            </div>
            <div className="ps-fold">
              <div className="ps-fold-in">
                {s.thinking.map((txt, j) => (
                  <div className="ps-text" key={j}>
                    {firstSentence(txt)}
                  </div>
                ))}
                {s.calls.map(c => (
                  <div className={`ps-call${c.status === 'error' ? ' bad' : ''}`} key={c.id}>
                    <span className="ps-cname">{c.toolName || 'tool'}</span>
                    <span className="ps-cargs">{callTarget(c)}</span>
                    <span className="ps-cres">
                      {c.status === 'error'
                        ? 'failed'
                        : c.durationMs != null
                          ? `${(c.durationMs / 1000).toFixed(1)}s`
                          : c.status === 'running'
                            ? '…'
                            : 'ok'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )
      })}

      {tasks.length > 0 && (
        <div className={`ps-task${open.task ? ' open' : ''}`}>
          <div className="ps-task-head" onClick={() => toggle('task')}>
            <span className="ps-task-title">
              {t('thinking.tasksFinished', String(tasks.length))}
            </span>
            <svg className="ps-chev" viewBox="0 0 10 10" aria-hidden="true">
              <path d="M3.6 2 6.6 5 3.6 8" />
            </svg>
          </div>
          <div className="ps-task-fold">
            <div className="ps-task-fold-in">
              {tasks.map(e => (
                <div className={`ps-task-item${e.status === 'error' ? ' failed' : ''}`} key={e.id}>
                  <span className="ps-task-name">{e.summary || e.text || e.id}</span>
                  <span className="ps-task-meta">
                    {e.status === 'error' ? 'failed' : e.durationMs != null ? `${(e.durationMs / 1000).toFixed(1)}s` : 'done'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {completed && totals.calls > 0 && (
        <div className="ps-total">
          <b>{t('thinking.totalLabel')}</b>
          <span className="ps-total-txt">
            {[
              t('thinking.batches', String(totals.batches)),
              t('thinking.calls', String(totals.calls)),
              totals.failed ? t('thinking.failed', String(totals.failed)) : '',
              totals.commands ? t('thinking.commands', String(totals.commands)) : '',
              totals.reads ? t('thinking.reads', String(totals.reads)) : '',
              totals.files ? t('thinking.files', String(totals.files)) : '',
              totals.web ? t('thinking.web', String(totals.web)) : '',
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
          <button type="button" onClick={() => setFoldTotals(v => !v)}>
            {foldTotals ? t('thinking.showBatches') : t('thinking.foldBatches')}
          </button>
        </div>
      )}

      {isThinking && (
        <div className="ps-status">
          <ThinkingOrb size={20} />
          <span className="ps-status-time">
            {((elapsedMs ?? 0) / 1000).toFixed(1)}s
          </span>
          <span className="ps-status-sep">·</span>
          <span className="ps-status-label">{t('thinking.running')}</span>
          {onExpand && (
            <button type="button" className="ps-status-review" onClick={onExpand}>
              {t('thinking.review')}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
