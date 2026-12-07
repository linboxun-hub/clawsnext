import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { WorkflowHeaderButton } from './WorkflowHeaderButton'

const { messages } = vi.hoisted(() => ({
  messages: {
    'workflow.title': '工作流',
    'workflow.paused': '已暂停',
    'help.shortcut.workflowPanel': '切换工作流步骤面板',
  },
}))

vi.mock('../../locales', () => ({
  useLanguage: () => ({ t: (key: string) => messages[key as keyof typeof messages] ?? key }),
}))

describe('WorkflowHeaderButton 顶栏工作流开关', () => {
  it('没有运行步骤时不渲染', () => {
    render(<WorkflowHeaderButton stepCount={0} open={false} onToggle={vi.fn()} />)
    expect(screen.queryByRole('button', { name: '工作流' })).toBeNull()
  })

  it('显示步骤数、展开状态并触发切换', () => {
    const onToggle = vi.fn()
    render(<WorkflowHeaderButton stepCount={3} open onToggle={onToggle} />)
    const button = screen.getByRole('button', { name: '工作流' })
    expect(button).toHaveAttribute('aria-expanded', 'true')
    expect(button).toHaveAttribute('aria-controls', 'workflow-task-panel')
    expect(button).toHaveTextContent('3')
    fireEvent.click(button)
    expect(onToggle).toHaveBeenCalledTimes(1)
  })

  it('暂停时显示状态', () => {
    render(<WorkflowHeaderButton stepCount={2} open={false} paused onToggle={vi.fn()} />)
    expect(screen.getByRole('button', { name: '工作流' })).toHaveTextContent('已暂停')
  })
})
