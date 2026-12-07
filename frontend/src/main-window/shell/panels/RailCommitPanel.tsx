/**
 * RailCommitPanel — 右侧「提交」面板：暂存勾选 + 提交信息 + 提交动作。
 *
 * 与「变更」面板读同一份 `rail_git_status`：那边点开看 diff，这里勾选要进暂存区的
 * 文件、写信息、提交。两边不共享 state（各拉各的），暂存/提交后各自刷新——
 * 面板是低频操作，多一次 status 调用（10~30ms）换来两个面板互不牵连。
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  railGitStatus,
  railGitStage,
  railGitCommit,
  type RailGitFile,
  type RailGitStatus as GitStatus,
} from '../../lib/api'
import { RailIconCommit } from '../railIcons'
import type { RailTranslate } from './slotDefs'

export function RailCommitPanel({ t }: { t: RailTranslate }) {
  const [status, setStatus] = useState<GitStatus | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  /** 勾选待暂存 / 待取消暂存的路径（相对「当前 git 态」的差异集） */
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)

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
      // 新状态到达即清空勾选：它是「相对上次状态的差异集」，状态变了就没有意义
      setPicked(new Set())
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [t])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const files = status?.files ?? []
  const staged = useMemo(() => files.filter(f => f.staged), [files])
  const unstaged = useMemo(() => files.filter(f => !f.staged), [files])

  const togglePick = useCallback((path: string) => {
    setPicked(prev => {
      const next = new Set(prev)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  }, [])

  /** 把勾选差异应用到 git：已暂存的被勾选 → 取消暂存；未暂存的被勾选 → 暂存 */
  const applyPicks = useCallback(async () => {
    if (picked.size === 0) return
    setBusy(true)
    setNote(null)
    try {
      const toStage: string[] = []
      const toUnstage: string[] = []
      for (const p of picked) {
        const f = files.find(x => x.path === p)
        if (!f) continue
        if (f.staged) toUnstage.push(p)
        else toStage.push(p)
      }
      if (toStage.length) await railGitStage(toStage, true)
      if (toUnstage.length) await railGitStage(toUnstage, false)
      await refresh()
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }, [picked, files, refresh])

  const doCommit = useCallback(
    async (stagedOnly: boolean) => {
      setBusy(true)
      setNote(null)
      try {
        const r = await railGitCommit(message, stagedOnly)
        setMessage('')
        setNote(
          r
            ? t('rail.gitCommitOk').replace('{hash}', r.shortHash ?? '')
            : t('rail.gitCommitFailed'),
        )
        await refresh()
      } catch (e) {
        setNote(`${t('rail.gitCommitFailed')}: ${e instanceof Error ? e.message : String(e)}`)
      } finally {
        setBusy(false)
      }
    },
    [message, refresh, t],
  )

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

  const renderRow = (f: RailGitFile) => (
    <label key={f.path} className={`rail-commit-row${f.staged ? ' is-staged' : ''}`}>
      <input
        type="checkbox"
        checked={picked.has(f.path)}
        onChange={() => togglePick(f.path)}
        aria-label={f.path}
      />
      <span className="rail-commit-path">{f.path}</span>
    </label>
  )

  return (
    <div className="rail-commit">
      <div className="rail-commit-bar">
        <RailIconCommit size={13} />
        <span className="rail-commit-branch">{status?.branch || '…'}</span>
        <button
          type="button"
          className="rail-git-refresh"
          onClick={() => void refresh()}
          title={t('common.refresh')}
        >
          ⟳
        </button>
      </div>

      <div className="rail-commit-list">
        {loading && !status ? (
          <div className="rail-git-msg">{t('common.loading')}</div>
        ) : error ? (
          <div className="rail-git-msg is-error">{error}</div>
        ) : files.length === 0 ? (
          <div className="rail-git-msg">{t('rail.gitClean')}</div>
        ) : (
          <>
            {staged.length > 0 && (
              <>
                <div className="rail-commit-group">{t('rail.gitStaged')}</div>
                {staged.map(renderRow)}
              </>
            )}
            {unstaged.length > 0 && (
              <>
                <div className="rail-commit-group">{t('rail.gitUnstaged')}</div>
                {unstaged.map(renderRow)}
              </>
            )}
          </>
        )}
      </div>

      <div className="rail-commit-editor">
        <textarea
          className="rail-commit-input"
          value={message}
          onChange={e => setMessage(e.target.value)}
          placeholder={t('rail.gitMessagePlaceholder')}
          rows={4}
          disabled={busy || files.length === 0}
        />
        <div className="rail-commit-actions">
          <button
            type="button"
            className="rail-commit-btn"
            onClick={() => void applyPicks()}
            disabled={busy || picked.size === 0}
          >
            {t('rail.gitApplyStage')}
          </button>
          <button
            type="button"
            className="rail-commit-btn is-primary"
            onClick={() => void doCommit(true)}
            disabled={busy || message.trim().length === 0 || staged.length === 0}
            title={t('rail.gitCommitStagedHint')}
          >
            {t('rail.gitCommitStaged')}
          </button>
          <button
            type="button"
            className="rail-commit-btn"
            onClick={() => void doCommit(false)}
            disabled={busy || message.trim().length === 0 || files.length === 0}
            title={t('rail.gitCommitAllHint')}
          >
            {t('rail.gitCommitAll')}
          </button>
        </div>
        {note && <div className="rail-commit-note">{note}</div>}
      </div>
    </div>
  )
}
