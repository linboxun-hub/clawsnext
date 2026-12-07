import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import type { TaskRun, TaskRunState } from '../../core/types'
import { useLanguage } from '../../locales'
import { IconCheck, IconCircleX, IconList, IconLoader2, IconX } from '../../ui/Icons'
import { fmtDuration } from './taskRunFormat'
import '../../styles/task-summary.css'

interface TaskSummaryProps {
  /** 本轮 ExecAgent 子任务台账；空数组也能打开摘要，显示空态。 */
  tasks: readonly TaskRun[]
  /** 打开完整执行追踪；未注入时不显示该入口。 */
  onOpenTrace?: () => void
}

const STATE_ICON: Record<TaskRunState, typeof IconCheck> = {
  running: IconLoader2,
  completed: IconCheck,
  failed: IconCircleX,
  interrupted: IconCircleX,
}

/**
 * 顶栏右侧“摘要”开关 + 任务摘要弹层。
 *
 * 数据只读投影 task_runs：不重建状态机、不推断并行。弹层 portal 到 body，
 * 避免 chat-header 的拖动/层叠上下文劫持 fixed 定位。
 */
export function TaskSummary({ tasks, onOpenTrace }: TaskSummaryProps) {
  const { t } = useLanguage()
  const [open, setOpen] = useState(false)
  const anchorRef = useRef<HTMLButtonElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState<CSSProperties>({})

  useLayoutEffect(() => {
    if (!open) return
    const update = () => {
      const rect = anchorRef.current?.getBoundingClientRect()
      if (!rect) return
      const width = Math.min(380, window.innerWidth - 16)
      const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8))
      const top = rect.bottom + 8
      setPosition({
        left,
        top,
        width,
        maxHeight: Math.max(120, window.innerHeight - top - 8),
      })
    }
    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null
      if (popoverRef.current?.contains(target) || anchorRef.current?.contains(target)) return
      setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const settled = tasks.filter(task => task.state !== 'running').length

  return (
    <>
      <button
        ref={anchorRef}
        type="button"
        className={`chat-header-btn chat-header-summary-btn${open ? ' is-active' : ''}`}
        aria-label={t('taskSummary.button')}
        title={t('taskSummary.button')}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(value => !value)}
      >
        <IconList size={15} strokeWidth={1.8} />
        <span className="chat-header-summary-label">{t('taskSummary.button')}</span>
        {tasks.length > 0 && <span className="chat-header-summary-count">{tasks.length}</span>}
      </button>

      {open &&
        createPortal(
          <div
            ref={popoverRef}
            className="task-summary-popover"
            style={position}
            role="dialog"
            aria-label={t('taskSummary.title')}
          >
            <div className="task-summary-head">
              <div className="task-summary-heading">
                <span className="task-summary-title">{t('taskSummary.title')}</span>
                <span className="task-summary-progress">
                  {settled}/{tasks.length}
                </span>
              </div>
              <button
                type="button"
                className="task-summary-close"
                onClick={() => setOpen(false)}
                aria-label={t('common.close')}
                title={t('common.close')}
              >
                <IconX size={13} />
              </button>
            </div>

            <div className="task-summary-body">
              {tasks.length === 0 ? (
                <div className="task-summary-empty">{t('taskSummary.empty')}</div>
              ) : (
                tasks.map(task => {
                  const StateIcon = STATE_ICON[task.state]
                  const duration = fmtDuration(task.duration_ms)
                  return (
                    <div className={`task-summary-item is-${task.state}`} key={task.run_id}>
                      <span className="task-summary-state" aria-hidden="true">
                        <StateIcon size={13} className={task.state === 'running' ? 'spin' : ''} />
                      </span>
                      <span className="task-summary-name" title={task.title}>
                        {task.title}
                      </span>
                      {task.origin?.task_no != null && (
                        <span className="task-summary-task-no">#{task.origin.task_no}</span>
                      )}
                      {duration && <span className="task-summary-duration">{duration}</span>}
                    </div>
                  )
                })
              )}
            </div>

            <div className="task-summary-foot">
              <span className="task-summary-subagents">
                {t('taskSummary.subagents')}
                <b>{tasks.length > 0 ? `${tasks.length} 个` : t('taskSummary.none')}</b>
              </span>
              {onOpenTrace && (
                <button
                  type="button"
                  className="task-summary-trace"
                  onClick={() => {
                    setOpen(false)
                    onOpenTrace()
                  }}
                >
                  {t('taskSummary.openTrace')}
                </button>
              )}
            </div>
          </div>,
          document.body,
        )}
    </>
  )
}
