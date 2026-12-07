/**
 * RailSideChatPanel — 右侧「Side Chat」面板。
 *
 * 这是既有的临时伙伴（`chat/SideChatPanel.tsx`）在右栏里的**落点适配**，
 * 不是第二套实现：会话状态、消息、执行体、模型选择全在原组件里，这里只做三件事：
 *   ① 把 `variant="rail"` 传下去，让原组件收起拖拽 / 拉伸 / 放大 / 最小化；
 *   ② 把 ChatPanel 的一堆回调原样转交（发送进主输入栏、直接提交、在途态上报）；
 *   ③ 没有会话时给一个明确的空态 + 开局入口，而不是一块空白。
 *
 * 为什么入口从「对话区左下角浮动钮」搬到顶栏 ⋯ 菜单：见 ChatPanel 里
 * `sidechat` 面板注册处的注释。短版——浮动钮常驻占版面，而右栏本身就是
 * 「主对话旁边再开一件事」的容器，Side Chat 正好属于那里。
 */

import { SideChatPanel } from '../../chat/SideChatPanel'
import { RailIconSideChat } from '../railIcons'
import type { RailTranslate } from './slotDefs'

export interface RailSideChatPanelProps {
  /** 后端临时会话 key；null = 还没有会话（渲染空态） */
  sessionKey: string | null
  modelName: string | undefined
  /** 关闭并销毁会话（父组件负责 side_chat_close + 清本地存储） */
  onClose: () => void
  /** 没有会话时点「开始」：父组件生成 key */
  onStart: () => void
  onSendToMain: (text: string) => void
  onSubmitToMain: (text: string) => void
  mainExecTitle: string | null | undefined
  onSendingChange?: (sending: boolean) => void
  t: RailTranslate
}

export function RailSideChatPanel({
  sessionKey,
  modelName,
  onClose,
  onStart,
  onSendToMain,
  onSubmitToMain,
  mainExecTitle,
  onSendingChange,
  t,
}: RailSideChatPanelProps) {
  if (!sessionKey) {
    return (
      <div className="rail-sidechat-empty">
        <RailIconSideChat size={20} />
        <div className="rail-sidechat-empty-title">{t('sideChat.railName')}</div>
        <div className="rail-sidechat-empty-hint">{t('sideChat.railEmptyHint')}</div>
        <button type="button" className="rail-sidechat-empty-btn" onClick={onStart}>
          {t('sideChat.railStart')}
        </button>
      </div>
    )
  }

  return (
    <div className="rail-sidechat">
      <SideChatPanel
        variant="rail"
        sessionKey={sessionKey}
        modelName={modelName}
        onClose={onClose}
        onSendToMain={onSendToMain}
        onSubmitToMain={onSubmitToMain}
        mainExecTitle={mainExecTitle}
        onSendingChange={onSendingChange}
      />
    </div>
  )
}
