import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { InputBarModeSwitcher } from './InputBarModeSwitcher'

const { messages } = vi.hoisted(() => ({
  messages: {
    'mode.switch': '切换模式',
    'mode.locked': '执行中暂不可切换模式',
    'mode.heading': '选择工作模式',
    'input.mode.leader': 'Leader',
    'input.mode.workflow': 'Workflow',
    'input.mode.custom': 'Custom',
    'input.mode.leader.desc': '编程任务优先',
    'input.mode.workflow.desc': '制作工作流必选',
    'input.mode.custom.desc': '我的专属 Agent',
    'input.mode.custom.manage': '管理 Agent…',
  },
}))

vi.mock('../../locales', () => ({
  useLanguage: () => ({ t: (key: string) => messages[key as keyof typeof messages] ?? key }),
}))

function renderSwitcher(overrides: Partial<Parameters<typeof InputBarModeSwitcher>[0]> = {}) {
  const props: Parameters<typeof InputBarModeSwitcher>[0] = {
    mode: 'workflow',
    executing: false,
    onSetMode: vi.fn(),
    onToggleWorkflowMode: vi.fn(async () => {}),
    onManageCustomAgents: vi.fn(),
    onError: vi.fn(),
    ...overrides,
  }
  render(<InputBarModeSwitcher {...props} />)
  return props
}

describe('InputBarModeSwitcher', () => {
  it('点击模式胶囊展开三种模式', () => {
    renderSwitcher()
    const trigger = screen.getByRole('button', { name: '切换模式' })
    expect(trigger).toHaveTextContent('WORKFLOW')
    fireEvent.click(trigger)
    expect(screen.getByRole('menu', { name: '切换模式' })).toBeInTheDocument()
    expect(screen.getAllByRole('menuitemradio')).toHaveLength(3)
  })

  it('从 Workflow 切回 Leader 时调用 onSetMode', async () => {
    const props = renderSwitcher()
    fireEvent.click(screen.getByRole('button', { name: '切换模式' }))
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Leader/ }))
    await waitFor(() => expect(props.onSetMode).toHaveBeenCalledWith('leader'))
    expect(props.onToggleWorkflowMode).not.toHaveBeenCalled()
  })

  it('切到 Workflow 时走权限确认链', async () => {
    const props = renderSwitcher({ mode: 'leader' })
    fireEvent.click(screen.getByRole('button', { name: '切换模式' }))
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Workflow/ }))
    await waitFor(() => expect(props.onToggleWorkflowMode).toHaveBeenCalledTimes(1))
    expect(props.onSetMode).not.toHaveBeenCalled()
  })

  it('执行中锁定切换', () => {
    renderSwitcher({ executing: true })
    const trigger = screen.getByRole('button', { name: '切换模式' }) as HTMLButtonElement
    expect(trigger.disabled).toBe(true)
    fireEvent.click(trigger)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('切换失败时上报错误', async () => {
    const error = new Error('任务执行中，暂不可切换模式')
    const props = renderSwitcher({
      onSetMode: vi.fn(async () => {
        throw error
      }),
    })
    fireEvent.click(screen.getByRole('button', { name: '切换模式' }))
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Leader/ }))
    await waitFor(() => expect(props.onError).toHaveBeenCalledWith(error))
  })

  it('管理 Agent 入口只打开管理页，不切换模式', () => {
    const props = renderSwitcher()
    fireEvent.click(screen.getByRole('button', { name: '切换模式' }))
    fireEvent.click(screen.getByRole('button', { name: '管理 Agent…' }))
    expect(props.onManageCustomAgents).toHaveBeenCalledTimes(1)
    expect(props.onSetMode).not.toHaveBeenCalled()
  })
})
