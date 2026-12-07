import { useCallback, useEffect, useRef, useState } from 'react'
import { IconBrain, IconCheck, IconChevronDown, IconSparkles, IconWorkflow } from '../../ui/Icons'
import { useLanguage } from '../../locales'

interface InputBarModeSwitcherProps {
  mode: string | undefined
  executing: boolean
  onSetMode?: (mode: string) => void | Promise<void>
  onToggleWorkflowMode?: () => void | Promise<void>
  onManageCustomAgents?: () => void
  onError?: (error: unknown) => void
}

type ModeId = 'leader' | 'workflow' | 'custom'
type ModeIcon = typeof IconBrain | typeof IconWorkflow | typeof IconSparkles

const MODES: ReadonlyArray<{
  id: ModeId
  icon: ModeIcon
  labelKey: string
  descKey: string
}> = [
  {
    id: 'leader',
    icon: IconBrain,
    labelKey: 'input.mode.leader',
    descKey: 'input.mode.leader.desc',
  },
  {
    id: 'workflow',
    icon: IconWorkflow,
    labelKey: 'input.mode.workflow',
    descKey: 'input.mode.workflow.desc',
  },
  {
    id: 'custom',
    icon: IconSparkles,
    labelKey: 'input.mode.custom',
    descKey: 'input.mode.custom.desc',
  },
]

/** 输入栏模式胶囊：恢复可点击下拉，避免只读 chip 让人无法切回 Leader。 */
export function InputBarModeSwitcher({
  mode,
  executing,
  onSetMode,
  onToggleWorkflowMode,
  onManageCustomAgents,
  onError,
}: InputBarModeSwitcherProps) {
  const { t } = useLanguage()
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const currentMode: ModeId = mode === 'workflow' || mode === 'custom' ? mode : 'leader'
  const CurrentIcon = MODES.find(item => item.id === currentMode)?.icon ?? IconBrain

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      setOpen(false)
      triggerRef.current?.focus()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const selectMode = useCallback(
    async (nextMode: ModeId) => {
      if (executing || nextMode === currentMode) return
      setOpen(false)
      try {
        if (nextMode === 'workflow' && onToggleWorkflowMode) {
          await onToggleWorkflowMode()
        } else {
          await onSetMode?.(nextMode)
        }
      } catch (error) {
        onError?.(error)
      }
    },
    [executing, currentMode, onToggleWorkflowMode, onSetMode, onError],
  )

  return (
    <div className="input-bar-mode-wrap" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className={`input-bar-chip mode-${currentMode}${executing ? ' is-processing' : ''}`}
        title={executing ? t('mode.locked') : t('mode.switch')}
        aria-label={t('mode.switch')}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={executing}
        onClick={() => setOpen(value => !value)}
      >
        {executing && (
          <span className="input-bar-status-dot" style={{ color: 'var(--mode-workflow)' }} />
        )}
        <CurrentIcon size={13} />
        <span className="input-bar-mode-text">
          {currentMode === 'custom' ? 'CUSTOM' : currentMode === 'workflow' ? 'WORKFLOW' : 'LEADER'}
        </span>
        <IconChevronDown size={10} />
      </button>

      {open && (
        <div className="input-bar-mode-menu" role="menu" aria-label={t('mode.switch')}>
          <div className="input-bar-mode-title">{t('mode.heading')}</div>
          {MODES.map(item => {
            const ItemIcon = item.icon
            const active = item.id === currentMode
            return (
              <button
                key={item.id}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                className={`input-bar-mode-option${active ? ' active' : ''}`}
                onClick={() => void selectMode(item.id)}
              >
                <span className={`input-bar-mode-option-name mode-${item.id}`}>
                  <ItemIcon size={13} /> {t(item.labelKey)}
                </span>
                <span className="input-bar-mode-option-desc">{t(item.descKey)}</span>
                {active && <IconCheck size={13} />}
              </button>
            )
          })}
          {onManageCustomAgents && (
            <button
              type="button"
              className="input-bar-mode-manage"
              onClick={() => {
                setOpen(false)
                onManageCustomAgents()
              }}
            >
              {t('input.mode.custom.manage')}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
