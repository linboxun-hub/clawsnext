/**
 * RailBrowserPanel — 右侧「浏览器」面板：地址栏 + 页面画面。
 *
 * ## 为什么是 iframe，不是一个真浏览器
 *
 * Tauri v2 的 `WebviewWindow` 只能是**顶层 OS 窗口**（没有 child-window 模式），
 * 所以「面板内嵌浏览器」只有两条路：
 *   ① iframe —— 本地文件 / `preview://` 完全可用；远程网页会被站点自己的
 *      `X-Frame-Options` 挡掉（知乎 / Google 等都 DENY），这是浏览器厂商的硬限制；
 *   ② 无装饰透明窗口覆盖在面板上 —— 能显任意网页，但要跟着主窗口 move/resize
 *      同步位置，多屏 / DPI / 贴靠下会漂移。
 *
 * 走 ①：不引依赖、不 hack 窗口几何，与已有的 `PreviewOverlay` 同一套沙箱模型
 * （`sandbox` 且**不给** `allow-same-origin` → framed 文档跑在 opaque origin，
 * 碰不到主应用）。代价是 CSP 的 `frame-src` 放宽到允许 http/https（安全变更，
 * 见 tauri.conf.json 的注释）。
 *
 * 被站点拒绝嵌入时用户看到的不是空白：加载超时未收到 `load` 事件 → 给出明确提示
 * 与「在 Agent 浏览器中打开」的一键 fallback（走已存在的 `browserOpenUrl`）。
 *
 * ## 为什么不做前进/后退
 *
 * 跨源 iframe 的 `contentWindow.history` 不可访问（同源策略），只能维护一份自己的
 * 历史栈。面板是窄栏，堆一个不完整的导航栏不如把空间留给地址栏和画面。
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { browserOpenUrl } from '../../lib/api'
import { RailIconBrowser } from '../railIcons'
import type { RailTranslate } from './slotDefs'

/** 默认落点：本地项目首页，不默认开外网（面板一开就跳外部站点很突兀） */
const DEFAULT_URL = 'preview://index.html'

/**
 * 规范化用户输入。
 *
 * 顺序即优先级，**不能调换**：
 *   ① 已带允许的协议（http/https/preview）→ 原样通过；
 *   ② `localhost`（可带端口 / 路径）→ 必须在「协议拒绝」**之前**判。`localhost:5174`
 *      长得像 scheme，但冒号后面是数字 = 端口而不是协议，放后面会被当成伪协议拒掉
 *      （实测第一版就是这个 bug：本机 dev 地址进不去）；
 *   ③ 其余带协议的（`javascript:` / `data:` / `file:` / `about:` …）→ 一律拒。
 *      这是面板唯一的安全边界，放进 iframe src 会执行代码或读本地文件；
 *   ④ 裸域名（含点）→ 补 `https://`；
 *   ⑤ 裸词 → 拒。面板没有搜索能力，把「你好」补成 `https://你好` 只得到一个错误页。
 */
export function normalizeUrl(raw: string): string | null {
  const s = raw.trim()
  if (!s) return null
  if (/^https?:\/\//i.test(s)) return s
  if (/^preview:\/\//i.test(s)) return s
  if (/^localhost(:\d+)?([/?#]|$)/i.test(s)) return `https://${s}`
  if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return null
  if (/^[^\s/]+\.[^\s/]+/.test(s)) return `https://${s}`
  return null
}

/** 加载超时：跨源 iframe 收不到 load 就认为被拒（这是唯一可用的判据） */
const LOAD_TIMEOUT_MS = 6000

export function RailBrowserPanel({ t }: { t: RailTranslate }) {
  const [input, setInput] = useState('')
  const [url, setUrl] = useState<string>(DEFAULT_URL)
  const [status, setStatus] = useState<'idle' | 'loading' | 'blocked'>('idle')
  const [note, setNote] = useState<string | null>(null)
  const frameRef = useRef<HTMLIFrameElement | null>(null)
  const timerRef = useRef<number | null>(null)

  const clearTimer = useCallback(() => {
    if (timerRef.current != null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  const go = useCallback(
    (raw: string) => {
      const target = normalizeUrl(raw)
      if (!target) {
        setNote(t('rail.browserBadUrl'))
        return
      }
      setNote(null)
      setUrl(target)
      setInput(target)
      setStatus('loading')
      clearTimer()
      // 超时未 load → 判定「可能被站点拒绝嵌入」，给 fallback 提示
      timerRef.current = window.setTimeout(() => {
        setStatus('blocked')
      }, LOAD_TIMEOUT_MS)
    },
    [clearTimer, t],
  )

  // 切换 URL 时 iframe 重新挂载（key 由调用方按 url 给），load 到了即清状态
  const onLoad = useCallback(() => {
    clearTimer()
    setStatus('idle')
  }, [clearTimer])

  useEffect(() => clearTimer, [clearTimer])

  const openInAgentBrowser = useCallback(async () => {
    try {
      await browserOpenUrl(url)
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e))
    }
  }, [url])

  return (
    <div className="rail-browser">
      <div className="rail-browser-bar">
        <RailIconBrowser size={13} />
        <input
          type="text"
          className="rail-browser-input"
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') go(input)
          }}
          placeholder={t('rail.browserPlaceholder')}
          aria-label={t('rail.browserPlaceholder')}
        />
        <button
          type="button"
          className="rail-browser-btn"
          onClick={() => go(input)}
          disabled={!input.trim()}
        >
          {t('rail.browserGo')}
        </button>
        <button
          type="button"
          className="rail-browser-btn"
          onClick={() => void openInAgentBrowser()}
          title={t('rail.browserOpenAgentHint')}
        >
          {t('rail.browserOpenAgent')}
        </button>
      </div>

      <div className="rail-browser-stage">
        {/* sandbox 且不给 allow-same-origin：framed 文档在 opaque origin 里运行，
            碰不到主应用的 DOM / storage。allow-popups 让「在新窗口打开」可用。 */}
        <iframe
          key={url}
          ref={frameRef}
          className="rail-browser-frame"
          src={url}
          title={t('rail.browser')}
          sandbox="allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox"
          referrerPolicy="no-referrer"
          onLoad={onLoad}
        />
        {status === 'loading' && <div className="rail-browser-mask">{t('common.loading')}</div>}
        {status === 'blocked' && (
          <div className="rail-browser-mask is-blocked">
            <div className="rail-browser-blocked-title">{t('rail.browserBlocked')}</div>
            <div className="rail-browser-blocked-hint">{t('rail.browserBlockedHint')}</div>
            <button
              type="button"
              className="rail-browser-btn is-primary"
              onClick={() => void openInAgentBrowser()}
            >
              {t('rail.browserOpenAgent')}
            </button>
          </div>
        )}
      </div>

      <div className="rail-browser-foot">
        {note && <span className="rail-browser-note">{note}</span>}
        <span className="rail-browser-tip">{t('rail.browserTip')}</span>
      </div>
    </div>
  )
}
