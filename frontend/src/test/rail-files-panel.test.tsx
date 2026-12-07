/**
 * 右侧「文件」面板：真实目录树、懒加载、右键自定义菜单、Agent 侧板预览。
 */
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RailFilesPanel } from '../main-window/shell/panels/RailFilesPanel'
import { closeRailFile } from '../main-window/shell/railFilePreview'

const listSpy = vi.fn()
const openSpy = vi.fn()
const revealSpy = vi.fn()

vi.mock('../main-window/lib/api', () => ({
  railListDir: (...args: unknown[]) => listSpy(...args),
  openPath: (...args: unknown[]) => openSpy(...args),
  revealPath: (...args: unknown[]) => revealSpy(...args),
}))

vi.mock('../main-window/chat/PreviewOverlay', () => ({
  FilePreviewContent: ({ path }: { path: string }) => (
    <div data-testid="agent-file-preview">{path}</div>
  ),
}))

const t = (key: string) => key

const ROOT = {
  path: 'D:\\proj',
  truncated: false,
  skippedHidden: 2,
  entries: [
    { name: 'src', path: 'D:\\proj\\src', kind: 'dir', size: 0, mtime: '' },
    { name: 'README.md', path: 'D:\\proj\\README.md', kind: 'file', size: 2048, mtime: '' },
    { name: 'archive.bin', path: 'D:\\proj\\archive.bin', kind: 'file', size: 4096, mtime: '' },
  ],
}

const SRC = {
  path: 'D:\\proj\\src',
  truncated: false,
  skippedHidden: 0,
  entries: [
    { name: 'main.rs', path: 'D:\\proj\\src\\main.rs', kind: 'file', size: 512, mtime: '' },
  ],
}

describe('RailFilesPanel（项目文件树）', () => {
  beforeEach(() => {
    closeRailFile()
    listSpy.mockReset()
    openSpy.mockReset()
    revealSpy.mockReset()
    listSpy.mockImplementation(async (path: string) => (path === '' ? ROOT : SRC))
  })

  it('挂载即读根目录，并显示真实条目；文件体积不常驻', async () => {
    render(<RailFilesPanel t={t} />)
    await waitFor(() => expect(screen.getByText('src')).toBeTruthy())
    expect(screen.getByRole('button', { name: /README/ })).toBeTruthy()
    expect(screen.getByText('D:\\proj')).toBeTruthy()
    expect(screen.queryByText('2.0 KB')).toBeNull()
  })

  it('点目录才读那一层（懒加载），再折叠不重新读', async () => {
    render(<RailFilesPanel t={t} />)
    await waitFor(() => expect(screen.getByText('src')).toBeTruthy())
    expect(listSpy).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByText('src'))
    await waitFor(() => expect(screen.getByRole('button', { name: /main/ })).toBeTruthy())
    expect(listSpy).toHaveBeenCalledTimes(2)
    expect(listSpy).toHaveBeenLastCalledWith('D:\\proj\\src', false)

    fireEvent.click(screen.getByText('src'))
    await waitFor(() => expect(screen.queryByRole('button', { name: /main/ })).toBeNull())
    expect(listSpy).toHaveBeenCalledTimes(2)

    fireEvent.click(screen.getByText('src'))
    await waitFor(() => expect(screen.getByRole('button', { name: /main/ })).toBeTruthy())
    expect(listSpy).toHaveBeenCalledTimes(2)
  })

  it('点文件在 Agent 面板内预览，不调用外部打开', async () => {
    render(<RailFilesPanel t={t} />)
    await waitFor(() => expect(screen.getByRole('button', { name: /README/ })).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: /README/ }))
    expect(await screen.findByTestId('agent-file-preview')).toHaveTextContent('D:\\proj\\README.md')
    expect(openSpy).not.toHaveBeenCalled()
  })

  it('预览顶栏支持定位文件与外部打开', async () => {
    render(<RailFilesPanel t={t} />)
    await waitFor(() => expect(screen.getByRole('button', { name: /README/ })).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: /README/ }))

    fireEvent.click(screen.getByRole('button', { name: 'common.revealInFolder' }))
    expect(revealSpy).toHaveBeenCalledWith('D:\\proj\\README.md')

    fireEvent.click(screen.getByRole('button', { name: 'preview.externalOpen' }))
    expect(openSpy).toHaveBeenCalledWith('D:\\proj\\README.md')
  })

  it('未知类型也进入 Agent 通用文件信息预览，不自动外部打开', async () => {
    render(<RailFilesPanel t={t} />)
    await waitFor(() => expect(screen.getByRole('button', { name: /archive/ })).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: /archive/ }))
    expect(await screen.findByTestId('agent-file-preview')).toHaveTextContent(
      'D:\\proj\\archive.bin',
    )
    expect(openSpy).not.toHaveBeenCalled()
  })

  it('返回文件树保留原展开状态', async () => {
    render(<RailFilesPanel t={t} />)
    await waitFor(() => expect(screen.getByRole('button', { name: /README/ })).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: /README/ }))
    fireEvent.click(screen.getByRole('button', { name: 'common.back' }))
    expect(screen.getByRole('button', { name: /README/ })).toBeTruthy()
    expect(screen.queryByTestId('agent-file-preview')).toBeNull()
  })

  it('右键只弹自定义菜单，不直接唤出文件管理器', async () => {
    render(<RailFilesPanel t={t} />)
    await waitFor(() => expect(screen.getByRole('button', { name: /README/ })).toBeTruthy())
    fireEvent.contextMenu(screen.getByRole('button', { name: /README/ }))
    expect(revealSpy).not.toHaveBeenCalled()
    expect(screen.getByRole('menu')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('menuitem', { name: 'common.revealInFolder' }))
    expect(revealSpy).toHaveBeenCalledWith('D:\\proj\\README.md')
  })

  it('隐藏条目计数可见，勾选后带 include_hidden 重读', async () => {
    render(<RailFilesPanel t={t} />)
    await waitFor(() => expect(screen.getByText('src')).toBeTruthy())
    expect(screen.getByText(/rail\.filesHiddenCount/)).toBeTruthy()

    fireEvent.click(screen.getByLabelText('rail.filesHidden'))
    await waitFor(() => expect(listSpy).toHaveBeenLastCalledWith('', true))
  })

  it('读取失败显示错误，不留空白', async () => {
    listSpy.mockRejectedValueOnce(new Error('目录不存在: D:\\x'))
    render(<RailFilesPanel t={t} />)
    await waitFor(() => expect(screen.getByText('目录不存在: D:\\x')).toBeTruthy())
  })

  it('IPC 未就绪（返回 null）有明确提示', async () => {
    listSpy.mockResolvedValueOnce(null)
    render(<RailFilesPanel t={t} />)
    await waitFor(() => expect(screen.getByText('rail.filesIpcFailed')).toBeTruthy())
  })

  it('空目录有提示', async () => {
    listSpy.mockResolvedValueOnce({
      path: 'D:\\proj',
      entries: [],
      truncated: false,
      skippedHidden: 0,
    })
    render(<RailFilesPanel t={t} />)
    await waitFor(() => expect(screen.getByText('rail.filesEmpty')).toBeTruthy())
  })

  it('截断有提示', async () => {
    listSpy.mockResolvedValueOnce({
      path: 'D:\\proj',
      entries: [{ name: 'a', path: 'D:\\proj\\a', kind: 'file', size: 1, mtime: '' }],
      truncated: true,
      skippedHidden: 0,
    })
    render(<RailFilesPanel t={t} />)
    await waitFor(() => expect(screen.getByText('rail.filesTruncated')).toBeTruthy())
  })
})
