/**
 * PlanInlineCard —— 「plan 流式记录」内联卡片的归属契约。
 *
 * 钉住的不变量：
 *  ① 计划任务行按 origin（plan_path + task_no）归属台账快照，状态由服务端写、
 *     不靠模型自报——没有归属运行的任务是 pending，绝不因位置猜一个状态
 *  ② 同任务多次执行（重试）取最后一次（attempt 最大）的状态
 *  ③ interrupted 显示为中断（is-cancelled），绝不伪装成完成
 *  ④ 无归属 / 不属本计划的派发进「其他派发」区，用台账自己的标题，
 *     不硬塞进任何计划任务（旧系统伪造 task_id 写错行的事故不重演）
 *  ⑤ 「展开」按钮才打开完整计划（按需，不自动弹）
 *
 * jsdom 不跑样式级联，断言走类名 + 文本（与 ExecIndicator.test 同口径）。
 */
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PlanData, TaskRun } from '../../core/types'
import { PlanInlineCard } from './PlanInlineCard'

vi.mock('../../locales', () => ({ useLanguage: () => ({ t: (key: string) => key }) }))

afterEach(cleanup)

const PLAN_PATH = 'C:/plans/clawsnext/demo.plan.md'

function plan(over: Partial<PlanData> = {}): PlanData {
  return {
    project: 'clawsnext',
    topic: '重构执行面板',
    goalType: 'code_generation',
    requirement: '把任务面板改为台账投影',
    status: 'active',
    context: '',
    tasks: [
      { id: 1, name: '盘点现有面板状态', understanding: '', status: 'pending', priority: 'high' },
      { id: 2, name: '改写渲染层', understanding: '', status: 'pending', priority: 'medium' },
      { id: 3, name: '补测试', understanding: '', status: 'pending', priority: 'low' },
    ],
    planPath: PLAN_PATH,
    ...over,
  }
}

function run(over: Partial<TaskRun> = {}): TaskRun {
  return {
    run_id: 'run-1',
    title: '盘点现有面板状态',
    task: '',
    goal_type: 'code_generation',
    origin: null,
    attempt: 1,
    state: 'running',
    started_at: 1000,
    settled_at: null,
    duration_ms: null,
    ok: null,
    summary: null,
    ...over,
  }
}

/** 归属到本计划第 N 个任务的一笔 */
const owned = (taskNo: number, over: Partial<TaskRun> = {}): TaskRun =>
  run({ origin: { plan_path: PLAN_PATH, task_no: taskNo }, ...over })

function rowClass(taskNo: number): string {
  const rows = document.querySelectorAll('.pic-row')
  const row = rows[taskNo - 1]
  if (!row) throw new Error(`第 ${taskNo} 个任务行未渲染`)
  return row.className
}

describe('PlanInlineCard 归属契约', () => {
  it('无任何运行时全部任务 pending', () => {
    render(<PlanInlineCard plan={plan()} runs={[]} />)
    expect(rowClass(1)).toContain('is-pending')
    expect(rowClass(2)).toContain('is-pending')
    expect(rowClass(3)).toContain('is-pending')
  })

  it('按 task_no 归属：运行中 → in_progress，完成 → completed', () => {
    render(
      <PlanInlineCard
        plan={plan()}
        runs={[
          owned(1, { run_id: 'r1', state: 'completed', duration_ms: 4200, ok: true }),
          owned(2, { run_id: 'r2', state: 'running' }),
        ]}
      />,
    )
    expect(rowClass(1)).toContain('is-completed')
    expect(rowClass(2)).toContain('is-in_progress')
    expect(rowClass(3)).toContain('is-pending')
  })

  it('同任务重试取最后一次（attempt 最大）的状态', () => {
    render(
      <PlanInlineCard
        plan={plan()}
        runs={[
          owned(1, { run_id: 'r1', attempt: 1, state: 'failed', duration_ms: 100 }),
          owned(1, { run_id: 'r2', attempt: 2, state: 'completed', duration_ms: 200, ok: true }),
        ]}
      />,
    )
    expect(rowClass(1)).toContain('is-completed')
  })

  it('interrupted 显示为中断，不伪装完成', () => {
    render(<PlanInlineCard plan={plan()} runs={[owned(1, { state: 'interrupted' })]} />)
    expect(rowClass(1)).toContain('is-cancelled')
    expect(rowClass(1)).not.toContain('is-completed')
  })

  it('origin 为 null 的派发不进任何任务行，落入「其他派发」', () => {
    render(
      <PlanInlineCard
        plan={plan()}
        runs={[
          owned(1, { run_id: 'r1', state: 'completed', duration_ms: 800, ok: true }),
          run({ run_id: 'r2', title: '顺手修个 Typo', state: 'running' }),
        ]}
      />,
    )
    // 任务 1 有自己的运行；Typo 那笔没有归属 → 不进任务 1 行
    expect(rowClass(1)).toContain('is-completed')
    expect(document.querySelector('.pic-other-label')).not.toBeNull()
    const others = document.querySelectorAll('.pic-row')
    expect(others[others.length - 1].textContent).toContain('顺手修个 Typo')
  })

  it('归属到别的 plan_path 的运行不算本计划的', () => {
    render(
      <PlanInlineCard
        plan={plan()}
        runs={[
          owned(1, {
            run_id: 'r1',
            origin: { plan_path: 'C:/plans/clawsnext/other.plan.md', task_no: 1 },
            state: 'completed',
            ok: true,
          }),
        ]}
      />,
    )
    expect(rowClass(1)).toContain('is-pending')
  })

  it('「展开」按钮打开完整计划（按需，不自动弹）', () => {
    const onOpenDetails = vi.fn()
    render(<PlanInlineCard plan={plan()} runs={[]} onOpenDetails={onOpenDetails} />)
    // 渲染本身不触发打开
    expect(onOpenDetails).not.toHaveBeenCalled()
    const btn = document.querySelector('.pic-expand')
    if (!btn) throw new Error('.pic-expand 未渲染')
    fireEvent.click(btn)
    expect(onOpenDetails).toHaveBeenCalledTimes(1)
  })
})
