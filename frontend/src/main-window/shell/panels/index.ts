/**
 * panels/index.ts — 右侧面板注册入口。
 *
 * 注册方式是显式函数而非模块副作用：由 RightRail 首次挂载时调用一次，
 * 数据页（tree / tokens）由 RightRail 在 props 变化时再调用一次
 * `registerDataRailPanels`（同 id 覆盖，HMR 下不会堆积）。
 *
 * 具体定义在 ./slotDefs —— 那边是 .tsx（含 JSX 图标与数据面板），
 * 本文件保持纯 TS 作为对外出口。
 */

import {
  buildDataRailPanelDefs as buildDataDefs,
  buildHomeRailPanelDef as buildHomeDef,
  buildRailPanelDefs as buildSlotDefs,
  type RailTokenUsage,
  type RailTranslate,
} from './slotDefs'
import { registerRailPanel, type RailPanelDef } from '../railRegistry'
import type { TimelineEntry } from '../../../core/types'

/** 注册全部面板定义；返回统一的注销函数（幂等：重复调用只覆盖同 id）。 */
function registerAll(defs: RailPanelDef[]): () => void {
  const disposers = defs.map(def => registerRailPanel(def))
  return () => {
    for (const dispose of disposers) dispose()
  }
}

/**
 * 注册起始页 + 6 个空槽面板。
 *
 * 数据页（tree / tokens）不在这里注册：它们依赖 timeline / tokenUsage，
 * 由 RightRail 经 `registerDataRailPanels` 注入，见下。
 */
export function registerAllRailPanels(t: RailTranslate): () => void {
  return registerAll([buildHomeDef(t), ...buildSlotDefs(t)])
}

/** 注册（或覆盖）tree / tokens 两条数据页。 */
export function registerDataRailPanels(
  t: RailTranslate,
  timeline?: TimelineEntry[],
  tokenUsage?: RailTokenUsage | null,
): () => void {
  return registerAll(buildDataDefs(t, timeline, tokenUsage))
}

export { buildHomeRailPanelDef, buildRailPanelDefs, buildDataRailPanelDefs } from './slotDefs'
export type { RailTranslate, RailTokenUsage } from './slotDefs'
