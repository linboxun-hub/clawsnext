import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { open as openDialog } from '@tauri-apps/plugin-dialog'
import { RailStataPanel } from './RailStataPanel'

const { invokeMock, listenMock } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
  listenMock: vi.fn(),
}))

vi.mock('../../../core/bridge', () => ({
  invoke: invokeMock,
  listen: listenMock,
}))

vi.mock('@tauri-apps/plugin-dialog', () => ({
  open: vi.fn(),
}))

vi.mock('../../lib/api', () => ({
  stataDetect: vi.fn(() =>
    Promise.resolve({
      found: true,
      executable: 'C:/Program Files/Stata18/StataSE-64.exe',
      flavor: 'SE',
      version: '18',
      source: 'config',
      message: 'StataSE-64.exe（Stata 18） · 来源 手动配置',
    }),
  ),
  stataConfigGet: vi.fn(() =>
    Promise.resolve({ executable: '', working_dir: 'C:/work', ssh: '', remote_cmd: '' }),
  ),
  stataConfigSet: vi.fn(() => Promise.resolve()),
  stataArtifacts: vi.fn(() => Promise.resolve([])),
  stataRun: vi.fn(() => Promise.resolve('run-1')),
  stataCancel: vi.fn(() => Promise.resolve({ killed: true, message: 'cancelled' })),
}))

const messages: Record<string, string> = {
  'rail.stataPick': '选择',
  'rail.stataCode': '代码',
  'rail.stataResult': '结果',
  'rail.stataArtifacts': '产物',
  'rail.stataCodeEmpty': '先选择一个 .do 文件',
  'rail.stataReady': '就绪',
  'common.loading': '加载中',
}

const t = (key: string) => messages[key] ?? key

describe('RailStataPanel 直接预览', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    invokeMock.mockImplementation((command: string) =>
      command === 'read_file' ? Promise.resolve('regress wage educ') : Promise.resolve(null),
    )
    listenMock.mockResolvedValue(() => {})
  })

  it('选中 do 文件后显示代码页并读取文件内容', async () => {
    vi.mocked(openDialog).mockResolvedValue('C:/work/analysis.do')
    render(<RailStataPanel t={t} />)

    expect(await screen.findByText('就绪')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '选择' }))

    expect(await screen.findByText('regress')).toBeInTheDocument()
    expect(invokeMock).toHaveBeenCalledWith('read_file', { path: 'C:/work/analysis.do' })
    expect(document.querySelector('.markdown-code-block')).not.toBeNull()
  })
})
