/**
 * 右侧「变更 / 提交」面板。
 *
 * 后端 shell 调 git（rail_git.rs），前端只消费 status / diff / stage / commit。
 * 这里 mock 掉 api，钉三件事：
 *   ① 变更列表来自真实 status（无硬编码），状态码徽标与增删计数正确分流；
 *   ② 点一条才读那一个文件的 diff，不一次拉全部；
 *   ③ 提交面板的「勾选差异 → 应用暂存」方向正确（已暂存被勾 = 取消暂存）。
 */
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RailChangesPanel } from '../main-window/shell/panels/RailChangesPanel'
import { RailCommitPanel } from '../main-window/shell/panels/RailCommitPanel'

const statusSpy = vi.fn()
const diffSpy = vi.fn()
const stageSpy = vi.fn()
const commitSpy = vi.fn()

vi.mock('../main-window/lib/api', () => ({
  railGitStatus: () => statusSpy(),
  railGitDiff: (p: string, s: boolean) => diffSpy(p, s),
  railGitStage: (p: string[], s: boolean) => stageSpy(p, s),
  railGitCommit: (m: string, s: boolean) => commitSpy(m, s),
}))

const t = (k: string) => k

const STATUS = {
  isRepo: true,
  root: 'D:\\proj',
  branch: 'dev/local-fork',
  untracked: 1,
  error: null,
  files: [
    { path: 'src/a.rs', status: 'M ', staged: true, additions: 12, deletions: 3 },
    { path: 'src/b.rs', status: ' M', staged: false, additions: 1, deletions: 0 },
    { path: 'new.txt', status: '??', staged: false, additions: null, deletions: null },
  ],
}

describe('RailChangesPanel', () => {
  beforeEach(() => {
    statusSpy.mockReset()
    diffSpy.mockReset()
    statusSpy.mockResolvedValue(STATUS)
    diffSpy.mockResolvedValue({
      path: 'src/a.rs',
      text: '@@ -1,3 +1,4 @@\n-old\n+new\n',
      additions: 1,
      deletions: 1,
      binary: false,
    })
  })

  it('列出真实变更文件、分支名、增删计数', async () => {
    render(<RailChangesPanel t={t} />)
    await waitFor(() => expect(screen.getByText('src/a.rs')).toBeTruthy())
    expect(screen.getByText('src/b.rs')).toBeTruthy()
    expect(screen.getByText('new.txt')).toBeTruthy()
    expect(screen.getByText('dev/local-fork')).toBeTruthy()
    expect(screen.getByText('+12 -3')).toBeTruthy()
    // 新文件（二进制/无 numstat）不显示计数，不留空串节点
    expect(screen.queryByText('+0 -0')).toBeNull()
  })

  it('点一条只读那一个文件的 diff，staged 决定看 index 还是 worktree', async () => {
    render(<RailChangesPanel t={t} />)
    await waitFor(() => expect(screen.getByText('src/a.rs')).toBeTruthy())
    expect(diffSpy).not.toHaveBeenCalled()

    fireEvent.click(screen.getByText('src/a.rs'))
    await waitFor(() => expect(diffSpy).toHaveBeenCalledWith('src/a.rs', true))
    expect(screen.getByText(/@@ -1,3 \+1,4 @@/)).toBeTruthy()

    // 未暂存的文件 → staged=false
    fireEvent.click(screen.getByText('src/b.rs'))
    await waitFor(() => expect(diffSpy).toHaveBeenCalledWith('src/b.rs', false))
  })

  it('按路径筛选', async () => {
    render(<RailChangesPanel t={t} />)
    await waitFor(() => expect(screen.getByText('src/a.rs')).toBeTruthy())
    fireEvent.change(screen.getByLabelText('rail.gitFilter'), { target: { value: 'b.rs' } })
    expect(screen.queryByText('src/a.rs')).toBeNull()
    expect(screen.getByText('src/b.rs')).toBeTruthy()
  })

  it('非 git 仓库有明确提示', async () => {
    statusSpy.mockResolvedValue({ ...STATUS, isRepo: false, root: '', error: 'not a git repo' })
    render(<RailChangesPanel t={t} />)
    await waitFor(() => expect(screen.getByText('rail.gitNotRepo')).toBeTruthy())
  })

  it('工作区干净有提示', async () => {
    statusSpy.mockResolvedValue({ ...STATUS, files: [], untracked: 0 })
    render(<RailChangesPanel t={t} />)
    await waitFor(() => expect(screen.getByText('rail.gitClean')).toBeTruthy())
  })
})

describe('RailCommitPanel', () => {
  // 组件里是 `t(key).replace('{hash}', hash)`。直通式 t 会让 replace 变成空操作，
  // 因而这里给这一个 key 一个带占位符的真文案，才能验到「短 hash 真的显示出来」。
  const tHash = (k: string) => (k === 'rail.gitCommitOk' ? '已提交 {hash}' : k)

  beforeEach(() => {
    statusSpy.mockReset()
    diffSpy.mockReset()
    stageSpy.mockReset()
    commitSpy.mockReset()
    statusSpy.mockResolvedValue(STATUS)
    stageSpy.mockResolvedValue(undefined)
    commitSpy.mockResolvedValue({ ok: true, shortHash: 'a1b2c3d', message: 'x' })
  })

  it('已暂存 / 未暂存分组，空信息时提交按钮禁用', async () => {
    render(<RailCommitPanel t={tHash} />)
    await waitFor(() => expect(screen.getByText('rail.gitStaged')).toBeTruthy())
    expect(screen.getByText('rail.gitUnstaged')).toBeTruthy()
    // message 为空 → 「提交暂存」禁用
    expect(screen.getByText('rail.gitCommitStaged').closest('button')).toBeDisabled()
  })

  it('勾选未暂存文件 → 应用暂存走 add；勾选已暂存 → 走 reset', async () => {
    render(<RailCommitPanel t={tHash} />)
    await waitFor(() => expect(screen.getByText('rail.gitUnstaged')).toBeTruthy())

    fireEvent.click(screen.getByLabelText('src/b.rs'))
    fireEvent.click(screen.getByText('rail.gitApplyStage'))
    await waitFor(() => expect(stageSpy).toHaveBeenCalledWith(['src/b.rs'], true))

    fireEvent.click(screen.getByLabelText('src/a.rs'))
    fireEvent.click(screen.getByText('rail.gitApplyStage'))
    await waitFor(() => expect(stageSpy).toHaveBeenCalledWith(['src/a.rs'], false))
  })

  it('「提交暂存」带 stagedOnly=true；「提交全部」带 false', async () => {
    render(<RailCommitPanel t={tHash} />)
    await waitFor(() => expect(screen.getByText('rail.gitStaged')).toBeTruthy())

    // 第一次：提交暂存
    fireEvent.change(screen.getByPlaceholderText('rail.gitMessagePlaceholder'), {
      target: { value: 'fix: 对齐图标' },
    })
    fireEvent.click(screen.getByText('rail.gitCommitStaged'))
    await waitFor(() => expect(commitSpy).toHaveBeenCalledWith('fix: 对齐图标', true))
    // 成功后输入框清空（避免把同一条信息重复提两次）
    await waitFor(() =>
      expect(screen.getByPlaceholderText('rail.gitMessagePlaceholder')).toHaveValue(''),
    )
    expect(screen.getByText(/a1b2c3d/)).toBeTruthy()

    // 第二次：重新填信息再提「提交全部」→ stagedOnly=false
    fireEvent.change(screen.getByPlaceholderText('rail.gitMessagePlaceholder'), {
      target: { value: 'fix: 再来一次' },
    })
    fireEvent.click(screen.getByText('rail.gitCommitAll'))
    await waitFor(() => expect(commitSpy).toHaveBeenCalledWith('fix: 再来一次', false))
  })

  it('非 git 仓库有明确提示', async () => {
    statusSpy.mockResolvedValue({ ...STATUS, isRepo: false, root: '', error: 'not a git repo' })
    render(<RailCommitPanel t={tHash} />)
    await waitFor(() => expect(screen.getByText('rail.gitNotRepo')).toBeTruthy())
  })
})
