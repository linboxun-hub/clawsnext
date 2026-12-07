import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { IconBrain, IconCheck, IconChevronDown, IconFlaskConical } from '../../ui/Icons'
import { useLanguage } from '../../locales'
import { playUiSound } from '../../ui/sound'

interface ModeSwitcherProps {
  mode: string | undefined
  executing: boolean
  onSetMode?: (mode: string) => void
  onOpenResearch?: () => void | Promise<void>
}

export function ModeSwitcher({ mode, executing, onSetMode, onOpenResearch }: ModeSwitcherProps) {
  const { t } = useLanguage()
  const [open, setOpen] = useState(false)
  const [switching, setSwitching] = useState(false)
  const [menuPos, setMenuPos] = useState({ top: 0, left: 0 })
  const rootRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const firstItemRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const updatePosition = () => {
      const rect = triggerRef.current?.getBoundingClientRect()
      if (!rect) return
      setMenuPos({ top: rect.bottom + 6, left: rect.left })
    }
    updatePosition()
    firstItemRef.current?.focus()
    const onPointerDown = (event: PointerEvent) => {
      if (
        !rootRef.current?.contains(event.target as Node) &&
        !menuRef.current?.contains(event.target as Node)
      ) {
        setOpen(false)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        setOpen(false)
        triggerRef.current?.focus()
      }
    }
    window.addEventListener('resize', updatePosition)
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('resize', updatePosition)
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const selectClawsNext = useCallback(() => {
    if (executing || switching) return
    setOpen(false)
    if ((mode ?? 'leader') === 'leader') return
    setSwitching(true)
    playUiSound('switch')
    try {
      onSetMode?.('leader')
    } finally {
      setSwitching(false)
    }
  }, [executing, switching, mode, onSetMode])

  const openResearch = useCallback(async () => {
    if (executing || switching) return
    setOpen(false)
    setSwitching(true)
    try {
      await onOpenResearch?.()
    } finally {
      setSwitching(false)
    }
  }, [executing, switching, onOpenResearch])

  return (
    <div className="mode-switcher" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="mode-switcher__trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${t('app.name')} · ${t('mode.switch')}`}
        title={executing ? t('mode.locked') : t('mode.switch')}
        disabled={executing || switching}
        onClick={() => setOpen(value => !value)}
      >
        <IconBrain size={15} aria-hidden />
        <span className="mode-switcher__label">{t('app.name')}</span>
        <IconChevronDown size={12} aria-hidden />
      </button>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            className="mode-switcher__menu"
            style={{ top: menuPos.top, left: menuPos.left }}
            role="menu"
            aria-label={t('mode.switch')}
          >
            <div className="mode-switcher__heading">{t('mode.heading')}</div>

            <button
              ref={firstItemRef}
              type="button"
              role="menuitemradio"
              aria-checked="true"
              className="mode-switcher__item"
              onClick={selectClawsNext}
            >
              <span className="mode-switcher__icon">
                <IconBrain size={16} aria-hidden />
              </span>
              <span className="mode-switcher__copy">
                <strong>{t('app.name')}</strong>
                <small>{t('mode.leader.desc')}</small>
              </span>
              <IconCheck size={14} className="mode-switcher__check" aria-hidden />
            </button>

            <button
              type="button"
              role="menuitem"
              className="mode-switcher__item"
              onClick={() => void openResearch()}
            >
              <span className="mode-switcher__icon mode-switcher__icon--research">
                <IconFlaskConical size={16} aria-hidden />
              </span>
              <span className="mode-switcher__copy">
                <strong>ClawsHerdr</strong>
                <small>{t('mode.research.desc')}</small>
              </span>
            </button>
          </div>,
          document.body,
        )}
    </div>
  )
}
