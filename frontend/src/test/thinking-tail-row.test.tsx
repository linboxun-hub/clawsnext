import { describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { ThinkingTailRow } from '../main-window/chat/ThinkingTailRow'

const TEXT = '用户只是打招呼。按 L2 4.2 输出契约：收到消息后先以 text 回应。'

describe('ThinkingTailRow（尾部思考行）', () => {
  it('完成后整行隐藏（状态栏只描述「正在进行」，结束后不残留 Thought 行）', () => {
    const { container } = render(
      <ThinkingTailRow text={TEXT} running={false} elapsedMs={4600} orbState="composing" />,
    )
    expect(container.querySelector('.think-row')).toBeNull()
    expect(screen.queryByText('Thought')).toBeNull()
    expect(screen.queryByText('4.6s')).toBeNull()
  })

  it('执行中：耗时 + Thinking… + 工具数，且默认收起', () => {
    render(<ThinkingTailRow text={TEXT} running elapsedMs={4600} orbState="composing" />)
    expect(screen.getByText('4.6s')).toBeTruthy()
    expect(screen.getByText('Thinking…')).toBeTruthy()
    expect(screen.queryByText('Thought')).toBeNull()
    expect(screen.getByRole('button').getAttribute('aria-expanded')).toBe('false')
  })

  it('执行中显示 Thinking… 与正在跑的工具数', () => {
    render(
      <ThinkingTailRow
        text={TEXT}
        running
        elapsedMs={2400}
        orbState="solving"
        runningTasks={2}
      />,
    )
    expect(screen.getByText('Thinking…')).toBeTruthy()
    expect(screen.getByText('2 running tasks')).toBeTruthy()
  })

  it('点击行展开/收起折叠区（执行中）', () => {
    render(<ThinkingTailRow text={TEXT} running elapsedMs={1000} orbState="weaving" />)
    const head = screen.getByRole('button')
    fireEvent.click(head)
    expect(head.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText(TEXT)).toBeTruthy()
    fireEvent.click(head)
    expect(head.getAttribute('aria-expanded')).toBe('false')
  })

  it('球在状态行第一个字符位（v57）', () => {
    const { container } = render(
      <ThinkingTailRow text={TEXT} running elapsedMs={1000} orbState="weaving" />,
    )
    const head = container.querySelector('.think-head')!
    const orb = head.firstElementChild as HTMLCanvasElement
    expect(orb.tagName).toBe('CANVAS')
    expect(orb.classList.contains('think-orb')).toBe(true)
    expect(orb.style.width).toBe('16px')
    // 球之后才是计时
    expect(head.textContent).toMatch(/^1\.0s/)
  })

  it('不给 elapsedMs 时按 turnMeta 自走计时（父组件不再每 100ms 重渲染）', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const startedAtMs = Date.now() - 3000
    const { container } = render(
      <ThinkingTailRow
        text=""
        running
        turnMeta={{ startedAtMs }}
        orbState="weaving"
      />,
    )
    expect(container.textContent).toContain('3.0s')
    act(() => {
      vi.advanceTimersByTime(1000)
    })
    expect(container.textContent).toContain('4.0s')
    vi.useRealTimers()
  })

  it('没有推理也没有在跑 → 不渲染', () => {
    const { container } = render(
      <ThinkingTailRow text="" running={false} elapsedMs={0} orbState="breathing" />,
    )
    expect(container.querySelector('.think-row')).toBeNull()
  })
})
