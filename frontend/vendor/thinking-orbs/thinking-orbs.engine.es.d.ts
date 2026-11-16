/**
 * thinking-orbs 引擎的类型声明（vendored 的 JS 无自带 .d.ts）。
 * 来源：npm 包 thinking-orbs（MIT © Jakub Antalik），见同目录 LICENSE.md。
 */

/** 单个绘制模式的函数：把一帧画到 2D 画布上。 */
export type OrbDrawFn = (
  ctx: CanvasRenderingContext2D,
  size: number,
  time: number,
  active: boolean,
  opts: unknown,
) => void

/** 预设解析结果：绘制函数 + 速度 + 绘制参数。 */
export interface OrbPreset {
  mode: string
  speed: number
  opts: unknown
}

/** 状态 → 绘制模式 的映射表。 */
export const MODE_DRAWS: Record<string, OrbDrawFn>
export const MODE_FRAMES: Record<string, unknown>
export const STATE_TO_MODE: Record<string, string>

export function resolvePreset(state: string, size?: number): OrbPreset
export function finalizeFrame(...args: unknown[]): unknown
export function makeProj(...args: unknown[]): unknown
export function paint(...args: unknown[]): void
export function paintFrame(...args: unknown[]): void
export function paintLines(...args: unknown[]): void
export function radiusScale(...args: unknown[]): number
