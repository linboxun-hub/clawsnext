import React from 'react'
import type { PlanData, PlanTask, TaskRun, TaskRunState, TaskStatus } from '../../core/types'
import { useLanguage } from '../../locales'
import { fmtDuration } from './taskRunFormat'
import '../../styles/plan-inline.css'

interface PlanInlineCardProps {
  plan: PlanData
  /** 本轮 task_runs 台账快照（服务端唯一真相；只读投影，不做状态机） */
  runs: TaskRun[]
  /** 完整计划详情（PlannerModal）——按需打开，不自动弹 */
  onOpenDetails?: () => void
}

/** 台账状态 → 计划任务展示状态。interrupted 绝不伪装成完成（与 TaskBubble 同口径） */
function runStateToTaskStatus(state: TaskRunState): TaskStatus {
  switch (state) {
    case 'running':
      return 'in_progress'
    case 'completed':
      return 'completed'
    case 'failed':
      return 'failed'
    case 'interrupted':
      return 'cancelled'
  }
}

const STATUS_SYMBOL: Record<TaskStatus, string> = {
  pending: '○',
  in_progress: '●',
  completed: '✓',
  cancelled: '—',
  failed: '✗',
}

interface PlanRow {
  key: string
  name: string
  status: TaskStatus
  attempt: number
  duration: string
}

/**
 * 计划内联卡片 —— 「plan 流式记录」在对话里的家。
 *
 * 数据两个来源，都不新建状态：
 * - 计划本体：useEvents 在 planner_create 成功时写下的 PlanData（唯一权威）；
 * - 执行状态：task_runs 台账快照按 origin（plan_path + task_no）归属到计划任务上，
 *   随快照事件实时刷新——这就是旧 plan_update 自报状态的替代：状态由执行代码写，
 *   不靠模型自觉。
 *
 * 归属只认后端显式给的 provenance 标签（dispatch 的 plan_path / task_no 入参）：
 * 没有标签的派发不硬塞给某个任务（旧系统伪造 task_id 把状态写到错行上的事故不重演），
 * 单独列在「其他派发」下，标题用台账自己的 title。
 */
export const PlanInlineCard: React.FC<PlanInlineCardProps> = ({ plan, runs, onOpenDetails }) => {
  const { t } = useLanguage()

  // 归属到本计划的派发：origin.plan_path 对得上（task_no 可空）
  const planRuns = runs.filter(r => r.origin?.plan_path === plan.planPath)
  const usedRunIds = new Set<string>()

  const taskRows: PlanRow[] = (plan.tasks ?? []).map((task: PlanTask) => {
    // 同一任务可能多次执行（重试）：取最后一次（attempt 最大）
    const mine = planRuns
      .filter(r => r.origin?.task_no === task.id)
      .sort((a, b) => a.attempt - b.attempt)
    const latest = mine[mine.length - 1]
    mine.forEach(r => usedRunIds.add(r.run_id))
    return {
      key: `task-${task.id}`,
      name: task.name,
      status: latest ? runStateToTaskStatus(latest.state) : 'pending',
      attempt: latest?.attempt ?? 0,
      duration: latest ? fmtDuration(latest.duration_ms) : '',
    }
  })

  // 无归属 / 不属本计划的派发：台账自己的标题，排在计划任务之后
  const otherRows: PlanRow[] = runs
    .filter(r => !usedRunIds.has(r.run_id))
    .map(r => ({
      key: `run-${r.run_id}`,
      name: r.title,
      status: runStateToTaskStatus(r.state),
      attempt: r.attempt,
      duration: fmtDuration(r.duration_ms),
    }))

  const allRows = [...taskRows, ...otherRows]
  const doneCount = allRows.filter(r => r.status === 'completed').length
  const inProgressCount = allRows.filter(r => r.status === 'in_progress').length
  const failedCount = allRows.filter(r => r.status === 'failed').length
  const interruptedCount = allRows.filter(r => r.status === 'cancelled').length
  const totalCount = allRows.length

  return (
    <div className="pic-card">
      <div className="pic-head">
        <span className="pic-badge">{t('planInline.title')}</span>
        <span className="pic-topic" title={plan.topic}>
          {plan.topic}
        </span>
        <span className={`pic-status ${plan.status === 'active' ? 'is-active' : 'is-archived'}`}>
          {plan.status === 'active' ? t('planner.active') : t('planner.archived')}
        </span>
        {onOpenDetails && (
          <button
            type="button"
            className="pic-expand"
            onClick={onOpenDetails}
            title={t('planInline.expand')}
            aria-label={t('planInline.expand')}
          >
            ⤢
          </button>
        )}
      </div>

      <div className="pic-meta">
        <span>
          {t('planner.project')}: {plan.project}
        </span>
        <span className="pic-meta-sep">·</span>
        <span>{plan.goalType}</span>
      </div>

      {plan.requirement && <div className="pic-req">{plan.requirement}</div>}

      <div className="pic-progress">
        <span>{t('planner.tasks', String(totalCount))}</span>
        <span className="pic-stats">
          {inProgressCount > 0 && (
            <span className="pic-stat-running">
              {inProgressCount} {t('planner.inProgress')}
            </span>
          )}
          <span className="pic-stat-done">
            {doneCount} {t('planner.completed')}
          </span>
          {failedCount > 0 && (
            <span className="pic-stat-failed">
              {failedCount} {t('planner.failed')}
            </span>
          )}
          {interruptedCount > 0 && (
            <span className="pic-stat-interrupted">
              {interruptedCount} {t('taskBubble.detail.stateInterrupted')}
            </span>
          )}
        </span>
      </div>

      <div className="pic-rows">
        {taskRows.map(row => (
          <div className={`pic-row is-${row.status}`} key={row.key}>
            <span className="pic-dot">{STATUS_SYMBOL[row.status]}</span>
            <span className="pic-name" title={row.name}>
              {row.name}
            </span>
            {row.attempt > 1 && <span className="pic-attempt">#{row.attempt}</span>}
            {row.duration && <span className="pic-duration">{row.duration}</span>}
          </div>
        ))}
        {otherRows.length > 0 && (
          <>
            <div className="pic-other-label">{t('planInline.otherRuns')}</div>
            {otherRows.map(row => (
              <div className={`pic-row is-${row.status}`} key={row.key}>
                <span className="pic-dot">{STATUS_SYMBOL[row.status]}</span>
                <span className="pic-name" title={row.name}>
                  {row.name}
                </span>
                {row.attempt > 1 && <span className="pic-attempt">#{row.attempt}</span>}
                {row.duration && <span className="pic-duration">{row.duration}</span>}
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  )
}
