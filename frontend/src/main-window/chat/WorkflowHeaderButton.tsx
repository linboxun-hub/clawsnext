import { IconWorkflow } from '../../ui/Icons'
import { useLanguage } from '../../locales'
import '../../styles/task-summary.css'

interface WorkflowHeaderButtonProps {
  stepCount: number
  open: boolean
  paused?: boolean
  onToggle: () => void
}

/** 顶栏工作流开关：与摘要按钮同一尺寸语言，替代旧的右下角恢复胶囊。 */
export function WorkflowHeaderButton({
  stepCount,
  open,
  paused = false,
  onToggle,
}: WorkflowHeaderButtonProps) {
  const { t } = useLanguage()
  if (stepCount <= 0) return null

  return (
    <button
      type="button"
      className={`chat-header-btn chat-header-workflow-btn${open ? ' is-active' : ''}${paused ? ' is-paused' : ''}`}
      aria-label={t('workflow.title')}
      title={t('help.shortcut.workflowPanel')}
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-controls="workflow-task-panel"
      onClick={onToggle}
    >
      <IconWorkflow size={15} />
      <span className="chat-header-workflow-label">{t('workflow.title')}</span>
      <span className="chat-header-workflow-count">{stepCount}</span>
      {paused && <span className="chat-header-workflow-paused">{t('workflow.paused')}</span>}
    </button>
  )
}
