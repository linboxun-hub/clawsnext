import { act, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { openRailPanel } from './railRegistry'
import { closeRailFile, openRailFile, useRailFilePreview } from './railFilePreview'

vi.mock('./railRegistry', () => ({
  openRailPanel: vi.fn(),
}))

function Probe() {
  const path = useRailFilePreview()
  return <div data-testid="preview-path">{path ?? 'none'}</div>
}

describe('railFilePreview', () => {
  beforeEach(() => {
    closeRailFile()
    vi.clearAllMocks()
  })

  it('打开文件时写入路径并展开 files 侧板', () => {
    render(<Probe />)
    act(() => openRailFile('D:/proj/a.csv'))
    expect(screen.getByTestId('preview-path')).toHaveTextContent('D:/proj/a.csv')
    expect(openRailPanel).toHaveBeenCalledWith('files')
  })

  it('关闭预览清空路径', () => {
    render(<Probe />)
    act(() => openRailFile('D:/proj/a.csv'))
    act(() => closeRailFile())
    expect(screen.getByTestId('preview-path')).toHaveTextContent('none')
  })
})
