/**
 * StatsLine —— 输入卡下方状态行（harness session-stats 的复刻）。
 *
 * 钉四件在真机上容易被忽略、但用户一眼能看出问题的事：
 * ① 三段数据齐全时按「速度 | 缓存命中 | 上下文」顺序渲染，用 | 分隔；
 * ② 任一段无读数就整段消失，**不把「不知道」印成 0**（0% 是谎话）；
 * ③ 缓存取整后为 0 时该段隐藏（真实值 0.2% 也不能显示成 0%）；
 * ④ 上下文占用 >80% 转警示、>95% 转严重，两个档位各自可辨。
 */
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { StatsLine } from './StatsLine'

describe('StatsLine', () => {
  it('三段齐全：速度 / 缓存命中 / 上下文，顺序与分隔符固定', () => {
    const { container } = render(
      <StatsLine
        tokensPerSecond={42.4}
        cacheHitPercent={72}
        contextUsed={12_800}
        contextLimit={128_000}
      />,
    )

    const items = [...container.querySelectorAll('.stats-line-item')].map(e => e.textContent)
    expect(items).toHaveLength(3)
    expect(items[0]).toContain('42')
    expect(items[0]).toContain('tok/s')
    expect(items[1]).toContain('缓存命中 72%')
    expect(items[2]).toContain('上下文')

    // 分隔符数量 = 段数 - 1
    expect(container.querySelectorAll('.stats-line-sep')).toHaveLength(2)
  })

  it('无读数不渲染假 0：全空返回 null，不占位', () => {
    const { container } = render(<StatsLine />)
    expect(container.firstChild).toBeNull()
  })

  it('缓存取整为 0 时隐藏该段（200/100000 不能印成 0%）', () => {
    const { container } = render(
      <StatsLine
        tokensPerSecond={30}
        cacheHitPercent={0.2}
        contextUsed={1000}
        contextLimit={128_000}
      />,
    )
    expect(container.textContent).not.toContain('0%')
    expect(container.textContent).not.toContain('缓存命中')
    // 其余两段仍在
    expect(container.textContent).toContain('tok/s')
    expect(container.textContent).toContain('上下文')
  })

  it('速度 0 或负数视为无读数（不显示 0 tok/s）', () => {
    const { container } = render(<StatsLine tokensPerSecond={0} cacheHitPercent={55} />)
    expect(container.textContent).not.toContain('tok/s')
    expect(container.textContent).toContain('缓存命中 55%')
  })

  it('上下文 >80% 转 warn、>95% 转 critical', () => {
    const normal = render(<StatsLine contextUsed={80_000} contextLimit={128_000} />)
    expect(normal.container.querySelector('.stats-line-ctx')?.className).not.toContain('is-warn')

    const warn = render(<StatsLine contextUsed={110_000} contextLimit={128_000} />)
    expect(warn.container.querySelector('.stats-line-ctx')?.className).toContain('is-warn')

    const critical = render(<StatsLine contextUsed={125_000} contextLimit={128_000} />)
    expect(critical.container.querySelector('.stats-line-ctx')?.className).toContain('is-critical')
  })

  it('上下文缺上限时不渲染该段（分母未知不编数）', () => {
    const { container } = render(<StatsLine contextUsed={5000} />)
    expect(screen.queryByText('上下文')).toBeNull()
    expect(container.querySelector('.stats-line-ctx')).toBeNull()
  })
})
