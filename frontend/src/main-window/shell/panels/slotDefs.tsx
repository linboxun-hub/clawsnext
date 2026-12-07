/**
 * panels/slotDefs.tsx — 右侧面板的**定义集合**（本文件只产出定义，不做注册）。
 *
 * 为什么要独立成 .tsx：`panels/index.ts` 是注册入口（纯 TS、无 JSX），
 * 而图标、空态组件与数据面板都是 JSX，放这里可以让 index.ts 保持 TypeScript 文件。
 *
 * 面板分三类：
 * 1. **起始页**（home）：搜索 + 4 条快捷入口（对齐 as-harness 的 empty-tab-view）；
 * 2. **数据页**（tree / tokens）：由 RightRail 从 props 注入，本文件提供
 *    基于数据构造定义的工厂（`buildDataRailPanelDefs`），RightRail 在数据变化时
 *    调用它并注册（同 id 覆盖，不会堆积）；
 * 3. **空槽**（files / changes / commit / terminal / browser / tools）：未来接真实
 *    功能前只渲染统一的 <RailPanelEmpty/>，**没有任何 mock 列表 / 假文件树 /
 *    假终端输出**。目前已毕业的见下方 REAL_PANELS。
 *
 * 文案全部走 i18n（rail.* key），由调用方把 t 传进来，注册表本身不碰 i18n。
 */

import { useState } from 'react'
import type { ComponentType, ReactNode } from 'react'
import type { TimelineEntry } from '../../../core/types'
import { openRailPanel, type RailPanelContext, type RailPanelDef } from '../railRegistry'
import { RailPanelEmpty } from '../RailPanelEmpty'
import { RailFilesPanel } from './RailFilesPanel'
import { RailChangesPanel } from './RailChangesPanel'
import { RailCommitPanel } from './RailCommitPanel'
import { RailBrowserPanel } from './RailBrowserPanel'
import { RailTerminalPanel } from './RailTerminalPanel'
import { RailStataPanel } from './RailStataPanel'
import {
  RailIconArrowRight,
  RailIconBrowser,
  RailIconChanges,
  RailIconChart,
  RailIconCommit,
  RailIconFiles,
  RailIconSearch,
  RailIconTerminal,
  RailIconTools,
  RailIconTree,
} from '../railIcons'

/** 语言包取词函数（由 RightRail 从 useLanguage() 传入，注册表本身不碰 i18n） */
export type RailTranslate = (key: string) => string

/** Token 用量（与 useSession.displayTokenUsage 结构一致；三字段全可缺省） */
export interface RailTokenUsage {
  inputTokens?: number
  outputTokens?: number
  cacheHitTokens?: number
}

// ─────────────────────────────────────────────────────────────
// 1. 起始页（home）
// ─────────────────────────────────────────────────────────────

interface QuickAction {
  /** 目标面板 id（点击 = openRailPanel(id)） */
  id: string
  titleKey: string
  descKey: string
  Icon: ComponentType<{ size?: number }>
}

/** 顺序即起始页从上到下的顺序 */
const QUICK_ACTIONS: readonly QuickAction[] = [
  { id: 'files', titleKey: 'rail.quickFiles', descKey: 'rail.quickFilesDesc', Icon: RailIconFiles },
  {
    id: 'changes',
    titleKey: 'rail.quickChanges',
    descKey: 'rail.quickChangesDesc',
    Icon: RailIconChanges,
  },
  {
    id: 'terminal',
    titleKey: 'rail.quickTerminal',
    descKey: 'rail.quickTerminalDesc',
    Icon: RailIconTerminal,
  },
  {
    id: 'browser',
    titleKey: 'rail.quickBrowser',
    descKey: 'rail.quickBrowserDesc',
    Icon: RailIconBrowser,
  },
  {
    id: 'stata',
    titleKey: 'rail.quickStata',
    descKey: 'rail.quickStataDesc',
    Icon: RailIconChart,
  },
]

/**
 * 起始页渲染：顶部搜索框（可过滤 4 条快捷入口）+ 一张快捷入口卡。
 *
 * 搜索是**纯前端过滤**（按标题 / 说明子串，大小写不敏感），不查后端。
 * 过滤状态由本组件自持；面板定义本身仍是幂等的纯函数（每次渲染返回同一组件）。
 */ export function RailHomePanel({ t }: { t: RailTranslate }) {
  const [query, setQuery] = useState('')

  const actions = QUICK_ACTIONS.map(a => ({
    ...a,
    title: t(a.titleKey),
    desc: t(a.descKey),
  }))
  const q = query.trim().toLowerCase()
  const filtered = q
    ? actions.filter(a => a.title.toLowerCase().includes(q) || a.desc.toLowerCase().includes(q))
    : actions

  return (
    <div className="rail-home">
      <div className="rail-home-inner">
        <div className="rail-home-search">
          <span className="rail-home-search-icon">
            <RailIconSearch size={14} />
          </span>
          <input
            type="text"
            className="rail-home-search-input"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder={t('rail.searchTabs')}
            aria-label={t('rail.searchTabs')}
          />
          <span className="rail-home-kbd" aria-hidden="true">
            Enter
          </span>
        </div>

        <div className="rail-home-card">
          {filtered.map(a => {
            const Icon = a.Icon
            return (
              <button
                key={a.id}
                type="button"
                className="rail-home-row"
                onClick={() => openRailPanel(a.id)}
              >
                <span className="rail-home-row-icon">
                  <Icon size={15} />
                </span>
                <span className="rail-home-row-text">
                  <span className="rail-home-row-title">{a.title}</span>
                  <span className="rail-home-row-desc">{a.desc}</span>
                </span>
                <span className="rail-home-row-arrow" aria-hidden="true">
                  <RailIconArrowRight size={14} />
                </span>
              </button>
            )
          })}
          {filtered.length === 0 && <div className="rail-home-none">{t('rail.noMatch')}</div>}
        </div>
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────
// 2. 数据页（tree / tokens）
// ─────────────────────────────────────────────────────────────

/** Token 数的紧凑显示：1234 → 1.2K。 */
export function fmtTokens(n?: number | null): string {
  if (n == null || !Number.isFinite(n)) return '—'
  if (n < 1000) return String(n)
  if (n < 1_000_000) return `${(n / 1000).toFixed(1)}K`
  return `${(n / 1_000_000).toFixed(2)}M`
}

/**
 * 会话树：与旧 `.chat-right` 第一段**同源同构** —— 取 timeline 末尾 16 条，
 * 每条一个节点（tool_call 圆点提亮），空时一行弱提示。
 */
export function RailTreePanel({ timeline, t }: { timeline?: TimelineEntry[]; t: RailTranslate }) {
  const entries = (timeline || []).slice(-16)
  return (
    <div className="cr-pane">
      <header className="cr-head">
        <RailIconTree size={14} />
        <span>{t('rail.tree')}</span>
      </header>
      <div className="cr-body cr-tree">
        {entries.map((e, i) => (
          <div className={`cr-node is-${e.kind}`} key={`cr-${i}`}>
            <span className="cr-dot" />
            <span className="cr-txt" title={e.toolName || e.text || e.kind}>
              {e.toolName || e.text || e.kind}
            </span>
          </div>
        ))}
        {entries.length === 0 && <div className="cr-empty">{t('rail.noExecRecord')}</div>}
      </div>
    </div>
  )
}

/** Token 用量：输入 / 输出 / 缓存命中三行（与旧右栏第二段一致）。 */
export function RailTokensPanel({
  tokenUsage,
  t,
}: {
  tokenUsage?: RailTokenUsage | null
  t: RailTranslate
}) {
  return (
    <div className="cr-pane">
      <header className="cr-head">
        <RailIconChart size={14} />
        <span>{t('rail.tokens')}</span>
      </header>
      <div className="cr-body">
        <div className="cr-kv">
          <span>{t('rail.tokenInput')}</span>
          <b>{fmtTokens(tokenUsage?.inputTokens)}</b>
        </div>
        <div className="cr-kv">
          <span>{t('rail.tokenOutput')}</span>
          <b>{fmtTokens(tokenUsage?.outputTokens)}</b>
        </div>
        <div className="cr-kv">
          <span>{t('rail.tokenCache')}</span>
          <b>{fmtTokens(tokenUsage?.cacheHitTokens)}</b>
        </div>
      </div>
    </div>
  )
}

/**
 * 构造 tree / tokens 两条数据面板定义。数据变化时 RightRail 重新构造并注册
 * （同 id 覆盖），不会产生重复 tab。
 */
export function buildDataRailPanelDefs(
  t: RailTranslate,
  timeline?: TimelineEntry[],
  tokenUsage?: RailTokenUsage | null,
): RailPanelDef[] {
  return [
    {
      id: 'tree',
      label: t('rail.tree'),
      icon: <RailIconTree size={14} />,
      order: 2,
      render: (_ctx: RailPanelContext): ReactNode => <RailTreePanel timeline={timeline} t={t} />,
    },
    {
      id: 'tokens',
      label: t('rail.tokens'),
      icon: <RailIconChart size={14} />,
      order: 3,
      render: (_ctx: RailPanelContext): ReactNode => (
        <RailTokensPanel tokenUsage={tokenUsage} t={t} />
      ),
    },
  ]
}

// ─────────────────────────────────────────────────────────────
// 3. 空槽面板（6 个）
// ─────────────────────────────────────────────────────────────

interface RailSlotSpec {
  id: string
  /** 面板名 / 工具条 tip 的 i18n key */
  labelKey: string
  /** 空槽说明的 i18n key */
  hintKey: string
  order: number
  Icon: ComponentType<{ size?: number }>
}

/** 顺序即 tab 栏从左到右的顺序（home 之后、tree / tokens 之后） */
const SLOT_SPECS: readonly RailSlotSpec[] = [
  {
    id: 'files',
    labelKey: 'rail.files',
    hintKey: 'rail.hintFiles',
    order: 10,
    Icon: RailIconFiles,
  },
  {
    id: 'changes',
    labelKey: 'rail.changes',
    hintKey: 'rail.hintChanges',
    order: 11,
    Icon: RailIconChanges,
  },
  {
    id: 'commit',
    labelKey: 'rail.commit',
    hintKey: 'rail.hintCommit',
    order: 12,
    Icon: RailIconCommit,
  },
  {
    id: 'terminal',
    labelKey: 'rail.terminal',
    hintKey: 'rail.hintTerminal',
    order: 13,
    Icon: RailIconTerminal,
  },
  {
    id: 'browser',
    labelKey: 'rail.browser',
    hintKey: 'rail.hintBrowser',
    order: 14,
    Icon: RailIconBrowser,
  },
  {
    id: 'tools',
    labelKey: 'rail.tools',
    hintKey: 'rail.hintTools',
    order: 15,
    Icon: RailIconTools,
  },
  {
    id: 'stata',
    labelKey: 'rail.stata',
    hintKey: 'rail.hintStata',
    order: 16,
    Icon: RailIconChart,
  },
]

/** 起始页 tab（id 固定为 home，order 0 排最左） */
export function buildHomeRailPanelDef(t: RailTranslate): RailPanelDef {
  return {
    id: 'home',
    label: t('rail.home'),
    icon: <RailIconSearch size={14} />,
    order: 0,
    render: (): ReactNode => <RailHomePanel t={t} />,
  }
}

/**
 * 已从占位毕业的面板 id → 真实组件。
 *
 * `files` 项目文件树、`changes` 变更列表、`commit` 提交、`browser` 网页预览、
 * `terminal` 内嵌 shell。前四者里前三的后端是新增的 Tauri command
 * （rail_list_dir / rail_git_*），`browser` 不接后端；`terminal` 的后端是
 * `rail_terminal.rs`（portable-pty + 读线程推流），理由与取舍见
 * ./RailTerminalPanel 与 ./termGrid 顶部注释。
 *
 * 剩下的 `tools` 仍是占位：后端没有对应能力（桌面自动化开关面板还没做），
 * 不放 mock 数据。
 */
const REAL_PANELS: Partial<Record<string, (props: { t: RailTranslate }) => ReactNode>> = {
  files: ({ t }) => <RailFilesPanel t={t} />,
  changes: ({ t }) => <RailChangesPanel t={t} />,
  commit: ({ t }) => <RailCommitPanel t={t} />,
  browser: ({ t }) => <RailBrowserPanel t={t} />,
  terminal: ({ t }) => <RailTerminalPanel t={t} />,
  stata: ({ t }) => <RailStataPanel t={t} />,
}

/**
 * 由语言包构造空槽定义。
 *
 * 每次语言切换会重新构造（label/hint 随之更新），注册表按同 id 覆盖，不会堆积。
 * id / label / icon / order 对已实现与未实现的面板完全一致——起始页快捷入口与
 * tab 栏不需要知道哪个毕业了。
 */
export function buildRailPanelDefs(t: RailTranslate): RailPanelDef[] {
  return SLOT_SPECS.map(spec => {
    const { Icon } = spec
    const Real = REAL_PANELS[spec.id]
    return {
      id: spec.id,
      label: t(spec.labelKey),
      icon: <Icon />,
      order: spec.order,
      // ctx.close 空槽阶段用不上；未来接真实面板后可用于「跳转即收起」。
      render: (_ctx: RailPanelContext): ReactNode =>
        Real ? (
          <Real t={t} />
        ) : (
          <RailPanelEmpty
            title={t(spec.labelKey)}
            hint={t(spec.hintKey)}
            icon={<Icon size={20} />}
          />
        ),
    }
  })
}
