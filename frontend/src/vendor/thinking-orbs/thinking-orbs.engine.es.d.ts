/**
 * thinking-orbs 引擎的类型声明（MIT © Jakub Antalik；来源与许可见 NOTICE.txt）。
 * 只覆盖本项目用到的两个导出：状态 → 预设、模式 → 绘制函数。
 */
export type OrbDraw = (
  ctx: CanvasRenderingContext2D,
  size: number,
  time: number,
  someFlag?: boolean,
  opts?: unknown,
) => void

export type OrbState =
  | 'working'
  | 'searching'
  | 'solving'
  | 'listening'
  | 'connecting'
  | 'weaving'
  | 'composing'
  | 'breathing'

export interface OrbPreset {
  mode: string
  speed: number
  opts?: unknown
}

export declare const MODE_DRAWS: Record<string, OrbDraw>
export declare const MODE_FRAMES: Record<string, unknown>
export declare const STATE_TO_MODE: Record<string, string>
export declare function resolvePreset(state: OrbState | string, size: number): OrbPreset
export declare function finalizeFrame(...args: unknown[]): unknown
export declare function makeProj(...args: unknown[]): unknown
export declare function paint(...args: unknown[]): unknown
export declare function paintFrame(...args: unknown[]): unknown
export declare function paintLines(...args: unknown[]): unknown
export declare function radiusScale(...args: unknown[]): unknown
