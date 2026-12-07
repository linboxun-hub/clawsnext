import { render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { TimelineEntry } from '../../core/types'
import { ProcessStream } from './ProcessStream'

vi.mock('./ThinkingOrb', () => ({ ThinkingOrb: () => null }))
vi.mock('../../locales', () => ({ useLanguage: () => ({ t: (key: string) => key }) }))

const task: TimelineEntry = {
  id: 'task-1',
  kind: 'task',
  text: '读取审查基准回归01',
  summary: '读取审查基准回归01',
  status: 'success',
  durationMs: 82_800,
}

describe('ProcessStream 任务摘要迁移', () => {
  it('只有任务条目时不再渲染消息流内摘要，统一交给右上角开关', () => {
    const { container } = render(<ProcessStream timeline={[task]} isThinking={false} />)
    expect(container).toBeEmptyDOMElement()
  })
})
