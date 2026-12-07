import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { canPreviewFile, FilePreviewContent } from './PreviewOverlay'
import { readFile } from '../lib/api'

vi.mock('../lib/api', () => ({
  readFile: vi.fn(() => Promise.resolve('regress wage educ')),
  readFileBase64: vi.fn(() => Promise.resolve('')),
  readDtaPreview: vi.fn(() => Promise.resolve(null)),
  readOfficePreview: vi.fn(() => Promise.resolve({ text: '', truncated: false })),
  getFileMetadata: vi.fn(() => Promise.resolve(null)),
  openPath: vi.fn(() => Promise.resolve()),
  revealPath: vi.fn(() => Promise.resolve()),
  hudUpdate: vi.fn(),
}))

vi.mock('@tauri-apps/api/core', () => ({
  convertFileSrc: vi.fn((p: string, protocol = 'asset') => `http://${protocol}.localhost/${p}`),
}))

vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, getDocument: vi.fn() }))

describe('Stata 结果文件预览', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('smcl 日志走内联文本预览并调用 read_file', async () => {
    render(<FilePreviewContent path="C:/work/results/run.smcl" />)

    expect(await screen.findByText('regress')).toBeInTheDocument()
    expect(readFile).toHaveBeenCalledWith('C:/work/results/run.smcl')
    expect(document.querySelector('.markdown-code-block')).not.toBeNull()
  })
})

describe('canPreviewFile', () => {
  it.each([
    'md',
    'html',
    'png',
    'pdf',
    'docx',
    'dta',
    'do',
    'ado',
    'smcl',
    'rs',
    'mp4',
    'mp3',
    'csv',
    'tsv',
    'xlsx',
    'pptx',
    'ods',
  ])('%s 支持 Agent 内联预览', ext => {
    expect(canPreviewFile(`C:/work/report.${ext}`)).toBe(true)
  })

  it.each(['bin', 'exe', 'zip'])('%s 不自动走外部打开', ext => {
    expect(canPreviewFile(`C:/work/report.${ext}`)).toBe(false)
  })
})
