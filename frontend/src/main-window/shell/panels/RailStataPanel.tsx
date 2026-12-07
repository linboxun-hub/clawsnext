/**
 * RailStataPanel — 右侧「Stata」面板：社科研究的回归执行台。
 *
 * ## 链路
 *
 * ```
 * ▶ 运行 ──► stata_run(doFile, cwd)              [invoke，立即返回 run_id]
 * 后端  ──► stata-log {run_id, line, stream}     [Tauri 事件，读线程逐行推]
 *       ──► stata-done {run_id, code, message}   [进程退出/取消]
 *       ──► stata_artifacts(cwd)                 [刷新产物列表]
 * ```
 *
 * 面板三视图：代码（选中 .do 直接读盘）/ 结果（运行输出实时滚动）/ 产物（Stata 原生导出）。
 * 代码与结果都走纯文本链，不要求用户先手工 export；产物仍保持原生 HTML/SVG 预览。
 *
 * ## 产物怎么「原生」显示
 *
 * Stata 侧只负责导出（xml_tab → HTML 表格、graph export → SVG、translate →
 * HTML 日志），本面板经 `preview://` 协议（convertFileSrc(path,'preview')）
 * 把这些本地产物渲染出来：HTML 用 sandbox iframe、图用 img、文本用
 * read_file 内联。**不解析、不重绘**——Stata 生成什么观感，面板就是什么观感。
 *
 * ## 事件过滤
 *
 * listen 是全局的：面板可能被 React 重挂（StrictMode 双挂 / 切 tab 再切回），
 * 也可能同时有两个 run（不会——运行中按钮置灰——但 v1 仍按 run_id 过滤，
 * 旧 run 的残余事件不画到新面板上）。
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { invoke, listen } from '../../../core/bridge'
import { open as openDialog } from '@tauri-apps/plugin-dialog'
import { convertFileSrc } from '@tauri-apps/api/core'
import {
  stataArtifacts,
  stataCancel,
  stataConfigGet,
  stataConfigSet,
  stataDetect,
  stataRun,
  type StataInstallInfo,
} from '../../lib/api'
import type { RailTranslate } from './slotDefs'
import MarkdownContent from '../../chat/MarkdownContent'

/** stata-log 事件载荷（与 rail_stata.rs 的 StataLogEvent 对应） */
interface StataLogPayload {
  run_id: string
  line: string
  stream: string
}

/** stata-done 事件载荷 */
interface StataDonePayload {
  run_id: string
  code: number | null
  message: string
}

interface Artifact {
  name: string
  path: string
  size: number
  ext: string
}

type Pane = 'code' | 'result' | 'artifacts'

/** 产物大小人类可读 */
function fmtSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

/** 一眼看出这个产物该用什么方式打开 */
function previewKind(ext: string): 'html' | 'image' | 'text' | 'external' {
  if (ext === 'html') return 'html'
  if (['svg', 'png', 'jpg', 'jpeg', 'gif', 'webp'].includes(ext)) return 'image'
  if (['txt', 'smcl', 'log', 'csv'].includes(ext)) return 'text'
  return 'external'
}

export function RailStataPanel({ t }: { t: RailTranslate }) {
  const [install, setInstall] = useState<StataInstallInfo | null>(null)
  const [cwd, setCwd] = useState('')
  const [doFile, setDoFile] = useState('')
  const [ssh, setSsh] = useState('')
  const [remoteCmd, setRemoteCmd] = useState('')
  const [manualPath, setManualPath] = useState('')
  const [running, setRunning] = useState(false)
  const [runId, setRunId] = useState<string | null>(null)
  const [logLines, setLogLines] = useState<string[]>([])
  const [artifacts, setArtifacts] = useState<Artifact[]>([])
  const [pane, setPane] = useState<Pane>('code')
  const [preview, setPreview] = useState<Artifact | null>(null)
  const [previewText, setPreviewText] = useState<string>('')
  const [codeText, setCodeText] = useState<string>('')
  const [codeState, setCodeState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const [status, setStatus] = useState('')

  const logRef = useRef<HTMLPreElement>(null)
  // 面板重挂时保留「当前 run」的引用：unlisten 后旧事件自然断掉
  const activeRunRef = useRef<string | null>(null)

  // ── 初始化：探测 + 读配置 ──
  useEffect(() => {
    let disposed = false
    ;(async () => {
      const [info, cfg] = await Promise.all([
        stataDetect().catch(() => null),
        stataConfigGet().catch(() => null),
      ])
      if (disposed) return
      if (info) setInstall(info)
      if (cfg) {
        setCwd(cfg.working_dir || '')
        setSsh(cfg.ssh || '')
        setRemoteCmd(cfg.remote_cmd || '')
      }
    })()
    return () => {
      disposed = true
    }
  }, [])

  // ── 代码预览：选中 .do 后直接读盘，切文件自动刷新 ──
  useEffect(() => {
    if (!doFile) {
      setCodeText('')
      setCodeState('idle')
      return
    }
    let cancelled = false
    setCodeState('loading')
    invoke<string>('read_file', { path: doFile })
      .then(text => {
        if (cancelled) return
        setCodeText(text ?? '')
        setCodeState('ready')
      })
      .catch(() => {
        if (cancelled) return
        setCodeText('')
        setCodeState('error')
      })
    return () => {
      cancelled = true
    }
  }, [doFile])

  // ── 事件订阅：stata-log / stata-done，按 activeRunRef 过滤 ──
  useEffect(() => {
    const unlog = listen<StataLogPayload>('stata-log', payload => {
      if (!activeRunRef.current || payload.run_id !== activeRunRef.current) return
      setLogLines(prev => [...prev, payload.line])
    })
    const undone = listen<StataDonePayload>('stata-done', async payload => {
      if (!activeRunRef.current || payload.run_id !== activeRunRef.current) return
      activeRunRef.current = null
      setRunning(false)
      setRunId(null)
      setStatus(payload.message)
      if (cwd) {
        const list = await stataArtifacts(cwd).catch(() => [])
        setArtifacts(list ?? [])
      }
    })
    return () => {
      unlog.then(f => f())
      undone.then(f => f())
    }
  }, [cwd])

  // 日志自动滚底
  useEffect(() => {
    const el = logRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [logLines])

  const refreshArtifacts = useCallback(async () => {
    if (!cwd) return
    const list = await stataArtifacts(cwd).catch(() => [])
    setArtifacts(list ?? [])
  }, [cwd])

  const handleRun = useCallback(async () => {
    if (running) return
    if (!doFile) {
      setStatus(t('rail.stataNeedDo'))
      return
    }
    if (!cwd) {
      setStatus(t('rail.stataNeedCwd'))
      return
    }
    setLogLines([])
    setStatus(t('rail.stataRunning'))
    setPane('result')
    try {
      const id = await stataRun({ doFile, cwd, ssh, remoteCmd })
      activeRunRef.current = id
      setRunId(id)
      setRunning(true)
    } catch (e) {
      setStatus(String(e))
    }
  }, [running, doFile, cwd, ssh, remoteCmd, t])

  const handleCancel = useCallback(async () => {
    if (!runId) return
    const r = await stataCancel(runId).catch(() => null)
    setStatus(r?.message ?? t('rail.stataCancelled'))
  }, [runId, t])

  const handleSaveManual = useCallback(async () => {
    await stataConfigSet({
      executable: manualPath.trim(),
      workingDir: cwd,
      ssh,
      remoteCmd,
    }).catch(() => null)
    const info = await stataDetect().catch(() => null)
    if (info) setInstall(info)
  }, [manualPath, cwd, ssh, remoteCmd])

  const openArtifact = useCallback(async (a: Artifact) => {
    setPreview(a)
    setPane('artifacts')
    const kind = previewKind(a.ext)
    if (kind === 'text') {
      const text = await invoke<string>('read_file', { path: a.path }).catch(() => '')
      setPreviewText(text ?? '')
    } else {
      setPreviewText('')
    }
    if (kind === 'external') {
      await invoke<void>('open_path', { path: a.path }).catch(() => null)
    }
  }, [])

  const pickDir = useCallback(async () => {
    try {
      const dir = await openDialog({
        directory: true,
        multiple: false,
        title: t('rail.stataPickCwd'),
      })
      if (typeof dir === 'string' && dir) {
        setCwd(dir)
        await stataConfigSet({
          executable: manualPath.trim(),
          workingDir: dir,
          ssh,
          remoteCmd,
        }).catch(() => null)
      }
    } catch {
      /* 用户取消 */
    }
  }, [t, manualPath, ssh, remoteCmd])

  const pickDo = useCallback(async () => {
    try {
      const file = await openDialog({
        multiple: false,
        title: t('rail.stataPickDo'),
        filters: [{ name: 'Stata do-file', extensions: ['do'] }],
      })
      if (typeof file === 'string' && file) {
        setDoFile(file)
        setPane('code')
      }
    } catch {
      /* 用户取消 */
    }
  }, [t])

  const detected = install?.found === true

  return (
    <div className="stata-panel">
      {/* ── 头部：路径 + 探测 chip + 运行控制 ── */}
      <div className="stata-head">
        <div className="stata-row">
          <span className="stata-label">{t('rail.stataCwd')}</span>
          <span className="stata-path" title={cwd}>
            {cwd || '—'}
          </span>
          <button type="button" className="stata-mini" onClick={pickDir}>
            {t('rail.stataChange')}
          </button>
        </div>
        <div className="stata-row">
          <span className="stata-label">{t('rail.stataDoFile')}</span>
          <span className="stata-path" title={doFile}>
            {doFile || '—'}
          </span>
          <button type="button" className="stata-mini" onClick={pickDo}>
            {t('rail.stataPick')}
          </button>
        </div>
        <div className="stata-row">
          <span className={`stata-chip ${detected ? 'ok' : 'bad'}`}>
            <i />
            {install?.message ?? t('rail.stataDetecting')}
          </span>
          {running ? (
            <button type="button" className="stata-run danger" onClick={handleCancel}>
              {t('rail.stataCancel')}
            </button>
          ) : (
            <button type="button" className="stata-run" onClick={handleRun}>
              ▶ {t('rail.stataRun')}
            </button>
          )}
        </div>

        {/* 未检测到 Stata：手动指定入口（探测链的兜底，永远可达） */}
        {!detected && (
          <div className="stata-manual">
            <input
              className="stata-input"
              value={manualPath}
              onChange={e => setManualPath(e.target.value)}
              placeholder={t('rail.stataManualPh')}
              spellCheck={false}
            />
            <button type="button" className="stata-mini" onClick={handleSaveManual}>
              {t('rail.stataSave')}
            </button>
          </div>
        )}

        {/* 远程 runner（学校服务器场景；空 = 本地） */}
        <div className="stata-row stata-remote">
          <span className="stata-label">{t('rail.stataRemote')}</span>
          <input
            className="stata-input"
            value={ssh}
            onChange={e => setSsh(e.target.value)}
            onBlur={() =>
              stataConfigSet({
                executable: manualPath.trim(),
                workingDir: cwd,
                ssh,
                remoteCmd,
              }).catch(() => null)
            }
            placeholder="user@server"
            spellCheck={false}
          />
        </div>
      </div>

      {/* ── 子 tab：代码 / 结果 / 产物 ── */}
      <div className="stata-tabs">
        <button
          type="button"
          className={`stata-tab ${pane === 'code' ? 'on' : ''}`}
          onClick={() => setPane('code')}
        >
          {t('rail.stataCode')}
        </button>
        <button
          type="button"
          className={`stata-tab ${pane === 'result' ? 'on' : ''}`}
          onClick={() => setPane('result')}
        >
          {t('rail.stataResult')}
        </button>
        <button
          type="button"
          className={`stata-tab ${pane === 'artifacts' ? 'on' : ''}`}
          onClick={() => {
            setPane('artifacts')
            refreshArtifacts()
          }}
        >
          {t('rail.stataArtifacts')}
          {artifacts.length > 0 && <em>{artifacts.length}</em>}
        </button>
      </div>

      {/* ── 主体 ── */}
      <div className="stata-body">
        {pane === 'code' ? (
          <div className="stata-code-pane">
            {!doFile ? (
              <div className="stata-empty">{t('rail.stataCodeEmpty')}</div>
            ) : codeState === 'loading' ? (
              <div className="stata-empty">{t('common.loading')}</div>
            ) : codeState === 'error' ? (
              <div className="stata-empty">{t('rail.stataCodeLoadFailed')}</div>
            ) : (
              <MarkdownContent content={`\`\`\`stata\n${codeText}\n\`\`\``} />
            )}
          </div>
        ) : pane === 'result' ? (
          <pre className="stata-log" ref={logRef}>
            {logLines.length > 0 ? logLines.join('\n') : t('rail.stataLogIdle')}
          </pre>
        ) : (
          <div className="stata-artifacts">
            {preview && (
              <div className="stata-preview">
                <div className="stata-preview-bar">
                  <span title={preview.path}>{preview.name}</span>
                  <button type="button" className="stata-mini" onClick={() => setPreview(null)}>
                    {t('rail.stataBack')}
                  </button>
                </div>
                {previewKind(preview.ext) === 'html' && (
                  <iframe
                    className="stata-frame"
                    title={preview.name}
                    sandbox=""
                    src={convertFileSrc(preview.path, 'preview')}
                  />
                )}
                {previewKind(preview.ext) === 'image' && (
                  <img
                    className="stata-img"
                    alt={preview.name}
                    src={convertFileSrc(preview.path, 'preview')}
                  />
                )}
                {previewKind(preview.ext) === 'text' && (
                  <pre className="stata-text">{previewText}</pre>
                )}
                {previewKind(preview.ext) === 'external' && (
                  <div className="stata-external">{t('rail.stataOpenedExternal')}</div>
                )}
              </div>
            )}
            {!preview && (
              <>
                {artifacts.length === 0 && (
                  <div className="stata-empty">{t('rail.stataNoArtifacts')}</div>
                )}
                {artifacts.map(a => (
                  <button
                    key={a.path}
                    type="button"
                    className="stata-artifact"
                    onClick={() => openArtifact(a)}
                  >
                    <span className={`stata-ext e-${a.ext}`}>{a.ext}</span>
                    <span className="stata-aname">{a.name}</span>
                    <span className="stata-asize">{fmtSize(a.size)}</span>
                  </button>
                ))}
              </>
            )}
          </div>
        )}
      </div>

      {/* ── 底部状态条 ── */}
      <div className="stata-foot">
        <span>{status || (running ? t('rail.stataRunning') : t('rail.stataReady'))}</span>
        {ssh && <span className="stata-mode">SSH · {ssh}</span>}
      </div>
    </div>
  )
}
