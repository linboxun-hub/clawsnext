import { useCallback, useEffect, useRef, useState } from 'react'
import { listen } from '../../core/bridge'
import { closeClawsHerdr, embedClawsHerdr } from '../lib/api'
import '../../styles/clawsherdr-panel.css'

interface ClawsHerdrPanelProps {
  onClose: () => void
}

type PanelMode = 'loading' | 'native' | 'preview'

export function ClawsHerdrPanel({ onClose }: ClawsHerdrPanelProps) {
  const tauriAvailable = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
  const [mode, setMode] = useState<PanelMode>(tauriAvailable ? 'loading' : 'preview')
  const [notice, setNotice] = useState('')
  const nativeRef = useRef(false)

  useEffect(() => {
    if (!tauriAvailable) return
    let cancelled = false
    void embedClawsHerdr()
      .then(() => {
        if (cancelled) {
          void closeClawsHerdr().catch(() => {})
          return
        }
        nativeRef.current = true
        setMode('native')
      })
      .catch(error => {
        if (cancelled) return
        setNotice(error instanceof Error ? error.message : String(error))
        setMode('preview')
      })
    return () => {
      cancelled = true
      if (nativeRef.current) {
        nativeRef.current = false
        void closeClawsHerdr().catch(() => {})
      }
    }
  }, [tauriAvailable])

  useEffect(() => {
    let cancelled = false
    let unlisten: (() => void) | undefined
    void listen('clawsherdr-embed-exited', () => {
      nativeRef.current = false
      if (!cancelled) onClose()
    }).then((stop: () => void) => {
      if (cancelled) stop()
      else unlisten = stop
    })
    return () => {
      cancelled = true
      unlisten?.()
    }
  }, [onClose])

  const handleClose = useCallback(() => {
    if (nativeRef.current) {
      nativeRef.current = false
      void closeClawsHerdr().finally(() => onClose())
    } else {
      onClose()
    }
  }, [onClose])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        handleClose()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [handleClose])

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === 'clawsherdr-return') handleClose()
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [handleClose])

  return (
    <section className="clawsherdr-panel" aria-label="ClawsHerdr 科研工作台">
      <div className="clawsherdr-panel__body">
        {mode === 'loading' && (
          <div className="clawsherdr-panel__status" role="status">
            <span className="clawsherdr-panel__spinner" aria-hidden />
            <span>正在启动完整 ClawsHerdr 工作台…</span>
          </div>
        )}
        {mode === 'preview' && (
          <>
            {notice && <div className="clawsherdr-panel__notice">{notice}，当前显示界面预览。</div>}
            <iframe
              className="clawsherdr-panel__frame"
              src="/clawsherdr/index.html?ui-preview=1&embed=1"
              title="ClawsHerdr"
              referrerPolicy="no-referrer"
            />
          </>
        )}
      </div>
    </section>
  )
}
