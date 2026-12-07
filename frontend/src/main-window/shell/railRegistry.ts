/**
 * railRegistry.ts — 右侧面板 tab 栏的**扩展点**（纯类型 + 注册表，无 UI）。
 *
 * 这是给未来功能用的扩展点：
 * ─ 任何模块都可以 import { registerRailPanel } 往右侧 tab 栏上加一个 tab，
 *   自带图标、角标与面板主体（render），注销函数即插即拔；
 * ─ 任何模块（例如聊天里点击文件名、命令面板）都可以 import { openRailPanel }
 *   把面板命令式拉到指定 tab，而不必知道 RightRail 挂在组件树的哪一层。
 *
 * 设计约束：
 * 1. 注册表不碰 i18n：label 是**调用方已翻译好的字符串**；
 * 2. 注册表不碰数据：render 只拿到 close()，面板内容完全由注册方决定；
 * 3. 不引入第三方状态库：模块内 Map + Set 订阅即可，React 侧用
 *    useSyncExternalStore 桥接（getSnapshot 返回稳定引用，避免死循环）；
 * 4. 同 id 覆盖：HMR / 重复调用不会堆积重复 tab。
 */

import { useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'

// ─────────────────────────────────────────────────────────────
// 1. 面板定义（扩展接口）
// ─────────────────────────────────────────────────────────────

export interface RailPanelDef {
  /** 唯一 id，同时作为激活态 key（也是 localStorage 里 activeId 的取值） */
  id: string
  /** Tab 标题（调用方已翻译好的字符串，注册表不碰 i18n） */
  label: string
  /** Tab 图标：14×14 stroke 线性图标（ReactNode） */
  icon: ReactNode
  /** 排序权重，小的在左；缺省按注册顺序（排在所有带 order 的项之后） */
  order?: number
  /** 角标数字，0/undefined 不显示 */
  badge?: number
  /** 面板主体。空槽阶段统一渲染 <RailPanelEmpty/> */
  render: (ctx: RailPanelContext) => ReactNode
}

export interface RailPanelContext {
  /** 关闭当前面板（回到恢复条态；效果等同点击右上角的收起按钮） */
  close: () => void
}

// ─────────────────────────────────────────────────────────────
// 2. 注册表本体
// ─────────────────────────────────────────────────────────────

/** 用 Map 保证「同 id 覆盖」时只有一个条目，同时保留插入顺序作为默认排序 */
const defs = new Map<string, RailPanelDef>()
const panelListeners = new Set<() => void>()

/**
 * 缓存快照：useSyncExternalStore 要求 getSnapshot 返回**引用稳定**的值 ——
 * 每次调用都 `[...defs.values()]` 会让 React 认为 store 每次都变了，无限重渲染。
 * 因此只有在注册表真正变更时才重建这个数组。
 */
let snapshot: RailPanelDef[] = []

function rebuildSnapshot(): void {
  snapshot = Array.from(defs.values())
    .map((def, registeredAt) => ({ def, registeredAt }))
    .sort((a, b) => {
      // order 小者在上；缺省 order 视为 +∞（排在显式排序之后），
      // 同 order（或都缺省）时按注册先后稳定排序。
      const ao = a.def.order ?? Number.POSITIVE_INFINITY
      const bo = b.def.order ?? Number.POSITIVE_INFINITY
      if (ao !== bo) return ao - bo
      return a.registeredAt - b.registeredAt
    })
    .map(entry => entry.def)

  // 复制一份再遍历：监听器在回调里退订也不会打乱当前轮次
  for (const fn of [...panelListeners]) fn()
}

/**
 * 注册一个右侧面板，返回注销函数。
 *
 * 幂等语义：同 id 的旧定义会被**覆盖**（而不是并列堆积）——HMR 或 StrictMode
 * 下重复执行注册代码时，工具条上始终只有一个按钮。覆盖后的排序位置按本次
 * 注册重算（会移到同 order 组的队尾），这与“最近一次声明生效”的直觉一致。
 */
export function registerRailPanel(def: RailPanelDef): () => void {
  defs.delete(def.id)
  defs.set(def.id, def)
  rebuildSnapshot()

  return () => {
    // 只在「当前登记的还是本次这个对象」时移除：
    // 否则 HMR 下旧模块的 cleanup 可能把新模块刚注册的定义误删。
    if (defs.get(def.id) === def) {
      defs.delete(def.id)
      rebuildSnapshot()
    }
  }
}

/** 当前注册表快照，已按 order 排好序。返回稳定引用，请视为只读。 */
export function getRailPanels(): RailPanelDef[] {
  return snapshot
}

/**
 * 该 id 是否已注册。
 *
 * 用途：从持久化 / URL / 命令式通道拿到的 id 在**真正切换前**做合法性校验
 * （RightRail 用它过滤 localStorage 里可能残留的已下线 tab）。
 */
export function hasRailPanel(id: string): boolean {
  return defs.has(id)
}

/** 订阅注册表变更（注册 / 覆盖 / 注销都会触发），返回退订函数 */
export function subscribeRailPanels(fn: () => void): () => void {
  panelListeners.add(fn)
  return () => {
    panelListeners.delete(fn)
  }
}

/** React hook：组件内读取面板列表（useSyncExternalStore 保证引用稳定） */
export function useRailPanels(): RailPanelDef[] {
  return useSyncExternalStore(subscribeRailPanels, getRailPanels, getRailPanels)
}

// ─────────────────────────────────────────────────────────────
// 3. 命令式开关通道
//
// 面板开关状态属于 RightRail 组件本身（用户点击 / localStorage 是权威来源），
// 这里只提供一条**单向命令广播**：谁都能喊「打开 files」，RightRail 订阅并执行。
// 不在这里存状态，避免出现两份互不同步的 activeId。
// ─────────────────────────────────────────────────────────────

export type RailPanelRequest =
  { kind: 'open'; id: string } | { kind: 'close' } | { kind: 'toggle'; id: string }

const requestListeners = new Set<(req: RailPanelRequest) => void>()

/** 订阅命令式开关请求（RightRail 内部使用），返回退订函数 */
export function subscribeRailPanelRequest(fn: (req: RailPanelRequest) => void): () => void {
  requestListeners.add(fn)
  return () => {
    requestListeners.delete(fn)
  }
}

function emitRailPanelRequest(req: RailPanelRequest): void {
  for (const fn of [...requestListeners]) {
    try {
      fn(req)
    } catch (err) {
      // 单个订阅方出错不能拖垮其它订阅方（工具条本身必须继续工作）
      console.warn('[rail] panel request listener failed:', err)
    }
  }
}

/**
 * 打开指定面板（未知 id 由 RightRail 忽略），并取消「整体隐藏」态。
 *
 * @example
 * // 聊天消息里点了 a.ts → 直接把右侧面板拉到「文件」tab
 * openRailPanel('files')
 */
export function openRailPanel(id: string): void {
  emitRailPanelRequest({ kind: 'open', id })
}

/** 关闭当前面板（回到工具条态） */
export function closeRailPanel(): void {
  emitRailPanelRequest({ kind: 'close' })
}

/** 切换指定面板：已是它则关闭，否则打开它 */
export function toggleRailPanel(id: string): void {
  emitRailPanelRequest({ kind: 'toggle', id })
}

// ─────────────────────────────────────────────────────────────
// 4. 开合状态镜像（只读）
//
// 权威状态仍在 RightRail 的 useState 里，这里只做**单向镜像**：
// RightRail 每次 open 变化就 setRailPanelOpen(open)，顶栏按钮用
// useRailPanelOpen() 读回来画对应方向的面板图标、写 aria-expanded。
// 不在这里改状态，避免出现第二份可写的 open。
// ─────────────────────────────────────────────────────────────

let railOpen = false
const openListeners = new Set<() => void>()

/** 由 RightRail 在 open 变化时调用；同值不触发订阅 */
export function setRailPanelOpen(open: boolean): void {
  if (railOpen === open) return
  railOpen = open
  for (const fn of [...openListeners]) fn()
}

/** React hook：当前右栏是否展开（初始渲染前为 false） */
export function useRailPanelOpen(): boolean {
  return useSyncExternalStore(
    fn => {
      openListeners.add(fn)
      return () => {
        openListeners.delete(fn)
      }
    },
    () => railOpen,
    () => railOpen,
  )
}
