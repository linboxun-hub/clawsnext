import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { LangProvider } from '../../locales'
import ExternalAgentsStatusBar from './ExternalAgentsStatusBar'
import * as api from '../lib/api'
import type { ExternalAgentStatus } from '../lib/api'

const { openRailFileSpy } = vi.hoisted(() => ({ openRailFileSpy: vi.fn() }))

vi.mock('../shell/railFilePreview', () => ({
  openRailFile: (...args: unknown[]) => openRailFileSpy(...args),
  closeRailFile: vi.fn(),
  useRailFilePreview: () => null,
}))

vi.mock('./PreviewOverlay', () => ({
  baseName: (path: string) => path.split(/[\\/]/).pop() || path,
}))

vi.mock('../lib/api', () => ({
  listAgentStatuses: vi.fn(),
  listAgentDeliverables: vi.fn(),
  listExternalAgents: vi.fn(),
  deleteAgentDeliverable: vi.fn(),
  notifyExtAgentRemoved: vi.fn().mockResolvedValue(undefined),
  extractAgentIcon: vi.fn().mockResolvedValue(null),
  getLanguage: vi.fn().mockResolvedValue(null),
}))

const REPORT_PATH = String.raw`C:\项目 资料\reports\验收 报告.md`
const LATEST_REPORT = '最近上报报告'

function status(lastEvent?: ExternalAgentStatus['last_event']): ExternalAgentStatus {
  return {
    agent: 'opencode',
    state: 'in_progress',
    task_id: 'new-task',
    updated_at: '2026-01-02T00:00:00Z',
    last_event: lastEvent,
  }
}

async function openAgent(lastEvent?: ExternalAgentStatus['last_event'], lang = 'zh') {
  vi.mocked(api.listAgentStatuses).mockResolvedValue([status(lastEvent)])
  localStorage.setItem('clawsnext_language', lang)
  await act(async () => {
    render(
      <LangProvider>
        <ExternalAgentsStatusBar />
      </LangProvider>,
    )
  })
  await act(async () => {
    fireEvent.click(
      screen.getByRole('button', {
        name: lang === 'en' ? 'External agent → opencode' : '外部 Agent · opencode',
      }),
    )
  })
  return screen.getByRole('dialog', { name: 'opencode' })
}

beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
  vi.mocked(api.listAgentDeliverables).mockResolvedValue([])
  vi.mocked(api.listExternalAgents).mockResolvedValue([])
})

afterEach(() => {
  cleanup()
  localStorage.clear()
})

describe('外部 Agent 最近上报报告预览', () => {
  it('把旧事件的报告标为最近上报，并将原始中文空格路径交给右侧预览', async () => {
    const dialog = await openAgent({
      status: 'done',
      summary: '上一项任务完成',
      report_path: REPORT_PATH,
      ts: '2026-01-01T00:00:00Z',
    })

    expect(within(dialog).queryByText('暂无交付物')).not.toBeInTheDocument()
    const latestReport = within(dialog).getByRole('button', { name: LATEST_REPORT })
    expect(latestReport).toHaveAttribute('title', `${LATEST_REPORT}\n${REPORT_PATH}`)
    expect(latestReport).toHaveTextContent('验收 报告.md')
    expect(openRailFileSpy).not.toHaveBeenCalled()

    await act(async () => {
      fireEvent.click(latestReport)
    })

    expect(openRailFileSpy).toHaveBeenCalledWith(REPORT_PATH)
    expect(screen.queryByRole('dialog', { name: 'opencode' })).not.toBeInTheDocument()
  })

  it.each([
    undefined,
    null,
    {},
    { report_path: null },
    { report_path: '' },
    { report_path: ' \t ' },
  ])('没有有效报告路径时不显示入口：%j', async lastEvent => {
    const dialog = await openAgent(lastEvent)
    expect(within(dialog).queryByRole('button', { name: LATEST_REPORT })).not.toBeInTheDocument()
    expect(openRailFileSpy).not.toHaveBeenCalled()
  })

  it('交付物列表仍在加载时也可预览最近上报报告', async () => {
    vi.mocked(api.listAgentDeliverables).mockReturnValue(new Promise(() => {}))
    const dialog = await openAgent({ report_path: REPORT_PATH })
    expect(within(dialog).getByText('加载中…')).toBeInTheDocument()

    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: LATEST_REPORT }))
    })
    expect(openRailFileSpy).toHaveBeenCalledWith(REPORT_PATH)
  })

  it('非空报告路径不做 trim 改写，原始值交给右侧预览', async () => {
    const paddedPath = ` \t${REPORT_PATH}\n `
    const dialog = await openAgent({ report_path: paddedPath })
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: LATEST_REPORT }))
    })

    expect(openRailFileSpy).toHaveBeenCalledWith(paddedPath)
  })

  it('英文界面明确标为上次上报的报告', async () => {
    const dialog = await openAgent({ report_path: REPORT_PATH }, 'en')
    expect(within(dialog).getByRole('button', { name: 'Last reported report' })).toBeInTheDocument()
    expect(within(dialog).queryByText(LATEST_REPORT)).not.toBeInTheDocument()
  })
})
