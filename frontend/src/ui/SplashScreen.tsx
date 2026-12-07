import { useEffect, useState } from 'react'
import type { ClawsNextAvatarState } from './ClawsNextAvatar'
import '../styles/splash.css'

interface InitItem {
  key: string
  label: string
  status: 'pending' | 'loading' | 'done' | 'error'
}

interface SplashScreenProps {
  items: InitItem[]
  fadeOut: boolean
}

const STEP_LABELS: Record<string, string> = {
  memory: 'Memory',
  tools: 'Tools',
  model: 'AI Model',
  ocr: 'OCR',
}

export function SplashScreen({ items, fadeOut }: SplashScreenProps) {
  const [statusText, setStatusText] = useState('Starting…')

  useEffect(() => {
    const loading = items.find(i => i.status === 'loading')
    if (loading) {
      setStatusText(`Loading ${STEP_LABELS[loading.key] || loading.key}…`)
    }
  }, [items])

  const avatarState: ClawsNextAvatarState = items.some(i => i.status === 'error')
    ? 'error'
    : items.length > 0 && items.every(i => i.status === 'done')
      ? 'success'
      : 'working'

  return (
    <div className={`splash-screen${fadeOut ? ' fade-out' : ''}`}>
      {/* 启动标记：狐首剪影（与应用图标同形）。眼睛用 surface-0 底色镂空，
          状态仍由 avatarState 驱动（错误态染色）。 */}
      <div className={`splash-mark is-${avatarState}`} aria-hidden="true">
        <svg viewBox="0 0 256 256" fill="none">
          <path
            d="M128 32 L157.9 86.4 L214.4 66.1 L191 131.2 L220.8 195.2 L156.8 178.1 L128 227.2 L99.2 178.1 L35.2 195.2 L65.1 131.2 L41.6 66.1 L98.1 86.4 Z"
            fill="currentColor"
          />
          <path d="M117.3 123.7 L93.9 139.7 L112 160 Z" fill="var(--surface-0)" />
          <path d="M138.7 123.7 L162.1 139.7 L144 160 Z" fill="var(--surface-0)" />
        </svg>
      </div>
      <div className="splash-status">{statusText}</div>
    </div>
  )
}
