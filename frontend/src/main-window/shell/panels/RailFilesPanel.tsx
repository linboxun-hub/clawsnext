/**
 * RailFilesPanel — 右侧「文件」面板：项目文件树 + Agent 文件预览。
 *
 * 数据来自 `rail_list_dir`（后端 `src-tauri/src/commands/rail_files.rs`，单层列举）。
 * 交互：
 *   · 单击目录 = 展开 / 折叠；单击文件 = 右侧 Agent 面板预览
 *   · 右键 = 自定义菜单（预览 / 定位 / 外部打开 / 复制路径），不直接唤出文件管理器
 *   · 文件树参考 annotree：紧凑图标行、目录在前、扩展名弱化、树枝引导线
 *   · 所有 Agent 文件点击统一走 railFilePreview，不再全屏覆盖
 */

import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { railListDir, openPath, revealPath, type RailDirEntry } from '../../lib/api'
import { IconArrowLeft, IconCopy, IconExternalLink, IconFile, IconFolder } from '../../../ui/Icons'
import { showAppFeedback } from '../../../ui/islandChannel'
import { RailIconFiles, RailIconArrowRight } from '../railIcons'
import { closeRailFile, openRailFile, useRailFilePreview } from '../railFilePreview'
import type { RailTranslate } from './slotDefs'

const FilePreviewContent = lazy(() =>
  import('../../chat/PreviewOverlay').then(module => ({ default: module.FilePreviewContent })),
)

/** 一层目录的状态：条目 + 加载态 + 错误。expanded 记录本层下已展开的子目录 */
interface DirState {
  entries: RailDirEntry[]
  loading: boolean
  error: string | null
  truncated: boolean
  skippedHidden: number
  expanded: Set<string>
}

const EMPTY: DirState = {
  entries: [],
  loading: false,
  error: null,
  truncated: false,
  skippedHidden: 0,
  expanded: new Set(),
}

interface FileContextMenu {
  x: number
  y: number
  path: string
  name: string
  kind: 'file' | 'dir'
}

function splitFileName(name: string): { base: string; ext: string } {
  const dot = name.lastIndexOf('.')
  if (dot <= 0 || dot === name.length - 1) return { base: name, ext: '' }
  return { base: name.slice(0, dot), ext: name.slice(dot + 1).toLowerCase() }
}

function fileTone(ext: string): string {
  if (['md', 'mdx', 'markdown', 'txt', 'log', 'rst'].includes(ext)) return 'doc'
  if (['csv', 'tsv', 'xls', 'xlsx', 'xlsm', 'ods', 'dta', 'parquet'].includes(ext)) return 'data'
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'ico', 'bmp'].includes(ext)) return 'image'
  if (
    ['rs', 'ts', 'tsx', 'js', 'jsx', 'py', 'go', 'java', 'c', 'cpp', 'cs', 'php', 'rb'].includes(
      ext,
    )
  ) {
    return 'code'
  }
  if (['json', 'jsonl', 'yaml', 'yml', 'toml', 'xml', 'ini', 'conf', 'env'].includes(ext))
    return 'config'
  if (['zip', 'rar', '7z', 'tar', 'gz', 'tgz'].includes(ext)) return 'archive'
  if (['mp4', 'mov', 'mkv', 'mp3', 'wav', 'flac'].includes(ext)) return 'media'
  return 'generic'
}

function folderTone(name: string): string {
  const key = name.toLowerCase()
  if (['src', 'source', 'lib', 'app', 'pages', 'components'].includes(key)) return 'code'
  if (['docs', 'doc', 'notes', '报告'].includes(key)) return 'doc'
  if (['test', 'tests', '__tests__'].includes(key)) return 'test'
  if (['config', 'configs', '.config'].includes(key)) return 'config'
  if (['data', 'datasets', '数据', '结果', 'results', 'output', 'out'].includes(key)) return 'data'
  if (['assets', 'images', 'icons', 'public'].includes(key)) return 'image'
  return 'default'
}

function FileTypeIcon({ entry }: { entry: RailDirEntry }) {
  if (entry.kind === 'dir') {
    return (
      <span className={`rail-file-type-icon is-folder tone-${folderTone(entry.name)}`} aria-hidden>
        <IconFolder size={15} />
      </span>
    )
  }
  const { ext } = splitFileName(entry.name)
  if (!ext) {
    return (
      <span className="rail-file-type-icon is-file tone-generic" aria-hidden>
        <IconFile size={14} />
      </span>
    )
  }
  return (
    <span className={`rail-file-type-icon is-file tone-${fileTone(ext)}`} aria-hidden>
      {ext.slice(0, 4).toUpperCase()}
    </span>
  )
}

async function copyText(path: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(path)
  } catch {
    const textarea = document.createElement('textarea')
    textarea.value = path
    textarea.style.position = 'fixed'
    textarea.style.opacity = '0'
    document.body.appendChild(textarea)
    textarea.select()
    document.execCommand('copy')
    textarea.remove()
  }
}

export function RailFilesPanel({ t }: { t: RailTranslate }) {
  const [layers, setLayers] = useState<Map<string, DirState>>(new Map())
  const [rootPath, setRootPath] = useState<string>('')
  const [showHidden, setShowHidden] = useState(false)
  const [contextMenu, setContextMenu] = useState<FileContextMenu | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const previewPath = useRailFilePreview()

  const patch = useCallback((key: string, next: Partial<DirState>) => {
    setLayers(prev => {
      const cur = prev.get(key) ?? EMPTY
      const map = new Map(prev)
      map.set(key, { ...cur, ...next })
      return map
    })
  }, [])

  const load = useCallback(
    async (key: string, path: string) => {
      patch(key, { loading: true, error: null })
      try {
        const listing = await railListDir(path, showHidden)
        if (!listing) {
          patch(key, { loading: false, error: t('rail.filesIpcFailed') })
          return
        }
        setLayers(prev => {
          const cur = prev.get(key) ?? EMPTY
          const map = new Map(prev)
          map.set(key, {
            ...cur,
            entries: listing.entries,
            truncated: listing.truncated,
            skippedHidden: listing.skippedHidden,
            loading: false,
            error: null,
          })
          return map
        })
        if (key === '') setRootPath(listing.path)
      } catch (e) {
        patch(key, { loading: false, error: e instanceof Error ? e.message : String(e) })
      }
    },
    [patch, showHidden, t],
  )

  useEffect(() => {
    void load('', '')
  }, [load])

  useEffect(() => {
    if (!contextMenu) return
    const close = () => setContextMenu(null)
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close()
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [contextMenu])

  const toggleDir = useCallback(
    (path: string) => {
      setLayers(prev => {
        const cur = prev.get('') ?? EMPTY
        const expanded = new Set(cur.expanded)
        if (expanded.has(path)) expanded.delete(path)
        else expanded.add(path)
        const map = new Map(prev)
        map.set('', { ...cur, expanded })
        return map
      })
      if (!layers.has(path)) void load(path, path)
    },
    [layers, load],
  )

  const reveal = useCallback(async (path: string) => {
    try {
      await revealPath(path)
    } catch (e) {
      showAppFeedback(e instanceof Error ? e.message : String(e), 'error')
    }
  }, [])

  const openExternally = useCallback(async (path: string) => {
    try {
      await openPath(path)
    } catch (e) {
      showAppFeedback(e instanceof Error ? e.message : String(e), 'error')
    }
  }, [])

  const copyPath = useCallback(
    async (path: string) => {
      try {
        await copyText(path)
        showAppFeedback(t('preview.externalPathCopied'), 'success')
      } catch (e) {
        showAppFeedback(e instanceof Error ? e.message : String(e), 'error')
      }
    },
    [t],
  )

  const handleRevealPreview = useCallback(async () => {
    if (!previewPath) return
    setActionError(null)
    try {
      await revealPath(previewPath)
    } catch (e) {
      setActionError(e instanceof Error ? e.message : String(e))
    }
  }, [previewPath])

  const handleOpenPreview = useCallback(async () => {
    if (!previewPath) return
    setActionError(null)
    try {
      await openPath(previewPath)
    } catch (e) {
      setActionError(e instanceof Error ? e.message : String(e))
    }
  }, [previewPath])

  const renderLayer = useCallback(
    (dirPath: string, depth: number): React.ReactNode => {
      const state = layers.get(dirPath)
      if (!state) return null
      const expandedSet = dirPath === '' ? state.expanded : (layers.get('')?.expanded ?? new Set())
      const entries = [...state.entries].sort((a, b) => {
        const dirDiff = Number(b.kind === 'dir') - Number(a.kind === 'dir')
        return dirDiff || a.name.localeCompare(b.name, 'zh-CN', { numeric: true })
      })
      return entries.map(entry => {
        const isDir = entry.kind === 'dir'
        const isOpen = expandedSet.has(entry.path)
        const { base, ext } = splitFileName(entry.name)
        return (
          <div key={entry.path}>
            <button
              type="button"
              className={`rail-file-row${isDir ? ' is-dir' : ''}${isOpen ? ' is-open' : ''}`}
              style={{ paddingLeft: 6 + depth * 14 }}
              onClick={() => {
                if (isDir) toggleDir(entry.path)
                else openRailFile(entry.path)
              }}
              onContextMenu={event => {
                event.preventDefault()
                const menuWidth = 196
                const menuHeight = isDir ? 96 : 152
                setContextMenu({
                  x: Math.max(8, Math.min(event.clientX, window.innerWidth - menuWidth - 8)),
                  y: Math.max(8, Math.min(event.clientY, window.innerHeight - menuHeight - 8)),
                  path: entry.path,
                  name: entry.name,
                  kind: entry.kind,
                })
              }}
              title={`${entry.path}${entry.mtime ? ` · ${entry.mtime}` : ''}`}
            >
              <span className={`rail-file-arrow${isOpen ? ' open' : ''}`} aria-hidden>
                {isDir ? <RailIconArrowRight size={11} /> : null}
              </span>
              <FileTypeIcon entry={entry} />
              <span className="rail-file-name">
                <span>{base}</span>
                {ext ? <span className="rail-file-ext">.{ext}</span> : null}
              </span>
            </button>
            {isDir && isOpen ? (
              <div className="rail-file-children">{renderLayer(entry.path, depth + 1)}</div>
            ) : null}
          </div>
        )
      })
    },
    [layers, toggleDir],
  )

  const root = layers.get('')
  const totalEntries = useMemo(() => (root ? root.entries.length : 0), [root])

  if (previewPath) {
    const previewName = previewPath.split(/[\\/]/).pop() || previewPath
    return (
      <div className="rail-files rail-file-preview">
        <div className="rail-file-preview-bar">
          <button
            type="button"
            className="rail-file-preview-btn"
            onClick={() => {
              closeRailFile()
              setActionError(null)
            }}
            aria-label={t('common.back')}
            title={t('common.back')}
          >
            <IconArrowLeft size={14} />
          </button>
          <span className="rail-file-preview-name" title={previewPath}>
            {previewName}
          </span>
          <button
            type="button"
            className="rail-file-preview-btn"
            onClick={() => void handleRevealPreview()}
            aria-label={t('common.revealInFolder')}
            title={t('common.revealInFolder')}
          >
            <IconFolder size={14} />
          </button>
          <button
            type="button"
            className="rail-file-preview-btn"
            onClick={() => void handleOpenPreview()}
            aria-label={t('preview.externalOpen')}
            title={t('preview.externalOpen')}
          >
            <IconExternalLink size={14} />
          </button>
        </div>
        {actionError ? <div className="rail-files-msg is-error">{actionError}</div> : null}
        <div className="rail-file-preview-body">
          <Suspense fallback={<div className="rail-files-msg">{t('common.loading')}</div>}>
            <FilePreviewContent path={previewPath} />
          </Suspense>
        </div>
      </div>
    )
  }

  return (
    <div className="rail-files">
      <div className="rail-files-bar">
        <button
          type="button"
          className="rail-files-root"
          onClick={() => void load('', '')}
          title={rootPath || t('rail.files')}
        >
          <RailIconFiles size={13} />
          <span className="rail-files-root-path">{rootPath || '…'}</span>
        </button>
        <label className="rail-files-hidden" title={t('rail.filesHiddenHint')}>
          <input
            type="checkbox"
            checked={showHidden}
            onChange={event => setShowHidden(event.target.checked)}
          />
          <span>{t('rail.filesHidden')}</span>
        </label>
      </div>

      <div className="rail-files-list" role="tree" aria-label={t('rail.files')}>
        {root?.loading && root.entries.length === 0 ? (
          <div className="rail-files-msg">{t('common.loading')}</div>
        ) : root?.error ? (
          <div className="rail-files-msg is-error">{root.error}</div>
        ) : totalEntries === 0 ? (
          <div className="rail-files-msg">{t('rail.filesEmpty')}</div>
        ) : (
          renderLayer('', 0)
        )}
      </div>

      <div className="rail-files-foot">
        {root?.truncated ? <span>{t('rail.filesTruncated')}</span> : null}
        {root && root.skippedHidden > 0 && !showHidden ? (
          <span>{t('rail.filesHiddenCount').replace('{n}', String(root.skippedHidden))}</span>
        ) : null}
        <span className="rail-files-tip">{t('rail.filesTip')}</span>
      </div>

      {contextMenu &&
        createPortal(
          <div
            className="rail-file-menu"
            role="menu"
            aria-label={contextMenu.name}
            style={{ left: contextMenu.x, top: contextMenu.y }}
            onMouseDown={event => event.stopPropagation()}
          >
            {contextMenu.kind === 'file' ? (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  openRailFile(contextMenu.path)
                  setContextMenu(null)
                }}
              >
                <IconFile size={14} />
                <span>{t('rail.filesPreview')}</span>
              </button>
            ) : null}
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                void reveal(contextMenu.path)
                setContextMenu(null)
              }}
            >
              <IconFolder size={14} />
              <span>{t('common.revealInFolder')}</span>
            </button>
            {contextMenu.kind === 'file' ? (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  void openExternally(contextMenu.path)
                  setContextMenu(null)
                }}
              >
                <IconExternalLink size={14} />
                <span>{t('preview.externalOpen')}</span>
              </button>
            ) : null}
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                void copyPath(contextMenu.path)
                setContextMenu(null)
              }}
            >
              <IconCopy size={14} />
              <span>{t('common.copyPath')}</span>
            </button>
          </div>,
          document.body,
        )}
    </div>
  )
}
