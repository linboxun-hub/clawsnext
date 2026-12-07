/**
 * RailChangesPanel — 右侧「变更」面板：工作区变更列表。
 *
 * 数据来自 `rail_git_status`（后端 shell 调 git，见 rail_git.rs）。
 * 每个条目显示 git 的两字母状态码徽标 + 路径 + 增删行数；点一条展开该文件的 diff。
 *
 * 与「提交」面板的分工：这里只**看**（有哪些文件、各改了多少、diff 长什么样），
 * 暂存与提交在 commit 面板做。两个面板读同一份 status，改完另一边刷新即可见。
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  railGitStatus,
  railGitDiff,
  type RailGitFile,
  type RailGitStatus as GitStatus,
} from '../../lib/api'
import { RailIconChanges } from '../railIcons'
import type { RailTranslate } from './slotDefs'

/** 两字母状态码 → 人能读懂的一个字。未登记的码原样显示，不猜 */
function statusLabel(code: string): string {
  const map: Record<string, string> = {
    M: '改',
    A: '增',
    D: '删',
    R: '改名',
    C: '复制',
    U: '冲突',
    T: '类型变',
    '?': '新',
  }
  // 取第一个非空格字母（XY 里 X=暂存态、Y=工作区态）
  const c = code.trim().charAt(0)
  return map[c] ?? code.trim() ?? '?'
}

/** 增删行数的紧凑显示：`+12 -3`。都为 null（二进制 / 新文件）时给占位 */
function fmtCounts(f: RailGitFile): string {
  const add = f.additions
  const del = f.deletions
  if (add == null && del == null) return ''
  return `+${add ?? 0} -${del ?? 0}`
}

export function RailChangesPanel({ t }: { t: RailTranslate }) {
  const [status, setStatus] = useState<GitStatus | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState('')
  const [openPath, setOpenPath] = useState<string | null>(null)
  const [diff, setDiff] = useState<{ text: string; binary: boolean } | null>(null)
  const [diffLoading, setDiffLoading] = useState(false)

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const s = await railGitStatus()
      if (!s) {
        setError(t('rail.gitIpcFailed'))
        return
      }
      setStatus(s)
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [t])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const files = useMemo(() => {
    const all = status?.files ?? []
    const q = filter.trim().toLowerCase()
    if (!q) return all
    return all.filter(f => f.path.toLowerCase().includes(q))
  }, [status, filter])

  const toggleDiff = useCallback(
    async (f: RailGitFile) => {
      if (openPath === f.path) {
        setOpenPath(null)
        setDiff(null)
        return
      }
      setOpenPath(f.path)
      setDiff(null)
      setDiffLoading(true)
      try {
        const d = await railGitDiff(f.path, f.staged)
        setDiff(d ? { text: d.text, binary: d.binary } : { text: '', binary: false })
      } catch (e) {
        setDiff({
          text: `${t('rail.gitDiffFailed')}: ${e instanceof Error ? e.message : String(e)}`,
          binary: false,
        })
      } finally {
        setDiffLoading(false)
      }
    },
    [openPath, t],
  )

  // ── 非 git 仓库 / git 不可用 ──
  if (status && !status.isRepo) {
    return (
      <div className="rail-git">
        <div className="rail-git-msg">
          <div>{t('rail.gitNotRepo')}</div>
          <div className="rail-git-msg-sub">{status.root || status.error}</div>
        </div>
      </div>
    )
  }

  return (
    <div className="rail-git">
      <div className="rail-git-bar">
        <span className="rail-git-branch" title={status?.root}>
          <RailIconChanges size={13} />
          <span className="rail-git-branch-name">{status?.branch || '…'}</span>
        </span>
        <input
          type="text"
          className="rail-git-filter"
          value={filter}
          onChange={e => setFilter(e.target.value)}
          placeholder={t('rail.gitFilter')}
          aria-label={t('rail.gitFilter')}
        />
        <button
          type="button"
          className="rail-git-refresh"
          onClick={() => void refresh()}
          title={t('common.refresh')}
        >
          ⟳
        </button>
      </div>

      <div className="rail-git-list">
        {loading && !status ? (
          <div className="rail-git-msg">{t('common.loading')}</div>
        ) : error ? (
          <div className="rail-git-msg is-error">{error}</div>
        ) : files.length === 0 ? (
          <div className="rail-git-msg">
            {status?.files.length ? t('rail.gitNoMatch') : t('rail.gitClean')}
          </div>
        ) : (
          files.map(f => {
            const isOpen = openPath === f.path
            const counts = fmtCounts(f)
            return (
              <div key={f.path}>
                <button
                  type="button"
                  className={`rail-git-row${isOpen ? ' is-open' : ''}`}
                  onClick={() => void toggleDiff(f)}
                  title={f.path}
                >
                  <span className={`rail-git-badge${f.staged ? ' is-staged' : ''}`}>
                    {statusLabel(f.status)}
                  </span>
                  <span className="rail-git-path">{f.path}</span>
                  {counts && <span className="rail-git-counts">{counts}</span>}
                </button>
                {isOpen && (
                  <div className="rail-git-diff">
                    {diffLoading ? (
                      <div className="rail-git-msg">{t('common.loading')}</div>
                    ) : diff?.binary ? (
                      <div className="rail-git-msg">{t('rail.gitBinary')}</div>
                    ) : (
                      <pre className="rail-git-diff-text">{diff?.text}</pre>
                    )}
                  </div>
                )}
              </div>
            )
          })
        )}
      </div>

      {status && status.files.length > 0 && (
        <div className="rail-git-foot">
          <span>{t('rail.gitFileCount').replace('{n}', String(status.files.length))}</span>
          {status.untracked > 0 && (
            <span>{t('rail.gitUntracked').replace('{n}', String(status.untracked))}</span>
          )}
          <span className="rail-git-tip">{t('rail.gitChangesTip')}</span>
        </div>
      )}
    </div>
  )
}
