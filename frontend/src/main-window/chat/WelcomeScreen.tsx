import { useCallback, useEffect, useState } from 'react'
import { useLanguage } from '../../locales'
import { hasResumeCandidate } from '../lib/api'
import '../../styles/welcome.css'

interface WelcomeScreenProps {
  onSend: (text: string, images?: string[]) => void
  startupStats: { tools: number; memories: number }
  /** 「继续对话」点击后由父级重拉历史（Session Shelf 恢复链） */
  onResume?: () => void
}

/**
 * 空会话态 —— 完全照 assistant-ui 的 ThreadWelcome + ThreadFollowupSuggestions。
 *
 * 结构（对应 aui 的类名）：
 *   .aui-thread-welcome-root      → .welcome-screen（撑满 + 内容列 672 居中）
 *   .aui-thread-welcome-center    → .welcome-inner（纵向居中）
 *   标题                           → .welcome-greeting（text-3xl semibold）
 *   .aui-thread-followup-suggestions → .welcome-suggestions（flex-wrap gap-2 居中）
 *   .aui-thread-followup-suggestion  → .welcome-suggestion（rounded-full border px-3 py-1 text-sm）
 *
 * 注意：图上的胶囊是**药丸形**（rounded-full），对应 aui 的 followup-suggestion，
 * 不是 welcome-suggestion（rounded-lg 大卡片）。两者别混。
 */
export function WelcomeScreen({ onSend, onResume }: WelcomeScreenProps) {
  const { t } = useLanguage()
  const [resumable, setResumable] = useState(false)
  const [resuming, setResuming] = useState(false)

  useEffect(() => {
    hasResumeCandidate()
      .then(v => setResumable(v === true))
      .catch(() => {})
  }, [])

  const handleResume = useCallback(async () => {
    if (resuming || !onResume) return
    setResuming(true)
    try {
      await onResume()
    } finally {
      setResuming(false)
    }
  }, [onResume, resuming])

  return (
    <div className="welcome-screen">
      <div className="welcome-inner">
        {/* aui 的欢迎标题就是一句朴素的大问句；不挂 logo、不加副标题装饰。
            原来那枚居中标记在图 2 里没有，已移除。 */}
        <h1 className="welcome-greeting">今天想做什么？</h1>

        {resumable && onResume && (
          <button
            type="button"
            className="welcome-resume-btn"
            onClick={() => void handleResume()}
            disabled={resuming}
          >
            {resuming ? '…' : t('welcome.resume')}
          </button>
        )}
      </div>
    </div>
  )
}
