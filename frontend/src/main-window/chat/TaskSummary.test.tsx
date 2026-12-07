import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { TaskRun } from '../../core/types'
import { TaskSummary } from './TaskSummary'

const { messages } = vi.hoisted(() => ({
  messages: {
    'taskSummary.button': '摘要',
    'taskSummary.title': '任务摘要',
    'taskSummary.empty': '暂无任务摘要',
    'taskSummary.subagents': '子智能体',
    'taskSummary.none': '暂无',
    'taskSummary.openTrace': '查看执行追踪',
    'common.close': '关闭',
  },
}))

vi.mock('../../locales', () => ({
  useLanguage: () => ({ t: (key: string) => messages[key as keyof typeof messages] ?? key }),
}))

function run(overrides: Partial<TaskRun> = {}): TaskRun {
  return {
    run_id: 'run-1',
    title: '读取审查基准回归01',
    task: '读取文件',
    goal_type: 'research',
    origin: { plan_path: 'C:/plans/a.plan.md', task_no: 3 },
    attempt: 1,
    state: 'completed',
    started_at: 1,
    settled_at: 82_800,
    duration_ms: 82_800,
    ok: true,
    summary: '完成',
    ...overrides,
  }
}

describe('TaskSummary 右上角摘要开关', () => {
  it('按钮显示任务数，点击展开任务摘要', () => {
    render(<TaskSummary tasks={[run()]} />)
    const button = screen.getByRole('button', { name: '摘要' })
    expect(button).toHaveAttribute('aria-expanded', 'false')
    expect(button).toHaveTextContent('1')

    fireEvent.click(button)
    expect(button).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('dialog', { name: '任务摘要' })).toBeInTheDocument()
    expect(screen.getByText('读取审查基准回归01')).toBeInTheDocument()
    expect(screen.getByText('1m23s')).toBeInTheDocument()
    expect(screen.getByText('#3')).toBeInTheDocument()
    expect(screen.getByText('1/1')).toBeInTheDocument()
    expect(screen.getByText('1 个')).toBeInTheDocument()
  })

  it('关闭按钮收起弹层', () => {
    render(<TaskSummary tasks={[run()]} />)
    fireEvent.click(screen.getByRole('button', { name: '摘要' }))
    fireEvent.click(screen.getByRole('button', { name: '关闭' }))
    expect(screen.queryByRole('dialog', { name: '任务摘要' })).toBeNull()
  })

  it('空台账显示空态，不显示执行追踪入口', () => {
    render(<TaskSummary tasks={[]} />)
    fireEvent.click(screen.getByRole('button', { name: '摘要' }))
    expect(screen.getByText('暂无任务摘要')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '查看执行追踪' })).toBeNull()
  })

  it('查看执行追踪会先收起摘要再回调', () => {
    const onOpenTrace = vi.fn()
    render(<TaskSummary tasks={[run()]} onOpenTrace={onOpenTrace} />)
    fireEvent.click(screen.getByRole('button', { name: '摘要' }))
    fireEvent.click(screen.getByRole('button', { name: '查看执行追踪' }))
    expect(onOpenTrace).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog', { name: '任务摘要' })).toBeNull()
  })

  it('Escape 与点击外部都会收起', () => {
    render(<TaskSummary tasks={[run()]} />)
    const button = screen.getByRole('button', { name: '摘要' })
    fireEvent.click(button)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: '任务摘要' })).toBeNull()

    fireEvent.click(button)
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('dialog', { name: '任务摘要' })).toBeNull()
  })
})
