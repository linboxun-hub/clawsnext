import { useEffect, useRef, useState } from 'react'

/**
 * 思考球 —— thinking-orbs 引擎（MIT，vendored 在 frontend/vendor/thinking-orbs）。
 *
 * 画法沿用 StatG 的实现：引擎只画线框，着色靠「画完用 source-in + 品牌色整块填充」
 * 做单色化。品牌色取 ClawsNext 的 `--accent`（暗色 #3b82f6 / 浅色 #111111 / 清新 #0b7a52），
 * 因此自动跟随主题。
 *
 * 引擎加载失败时降级为三个点的省略号——绝不因动画崩掉整个消息流。
 */
export function ThinkingOrb({ size = 20 }: { size?: number }) {
  const ref = useRef<HTMLCanvasElement | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const cv = ref.current
    if (!cv) return
    let raf = 0
    let stopped = false
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    cv.width = Math.round(size * dpr)
    cv.height = Math.round(size * dpr)
    cv.style.width = size + 'px'
    cv.style.height = size + 'px'

    import('../../../vendor/thinking-orbs/thinking-orbs.engine.es.js')
      .then(mod => {
        if (stopped) return
        const preset = mod.resolvePreset('weaving', size)
        const draw = mod.MODE_DRAWS[preset.mode]
        if (typeof draw !== 'function') {
          setFailed(true)
          return
        }
        const ctx = cv.getContext('2d')
        if (!ctx) {
          setFailed(true)
          return
        }
        // 必须在元素挂进 DOM 之后取：游离节点读不到 CSS 变量，会取到空串。
        const color = getComputedStyle(cv).getPropertyValue('--accent').trim() || '#3b82f6'
        const frame = () => {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
          ctx.clearRect(0, 0, size, size)
          draw(ctx, size, (performance.now() / 1000) * preset.speed, true, preset.opts)
          ctx.globalCompositeOperation = 'source-in'
          ctx.fillStyle = color
          ctx.fillRect(0, 0, size, size)
          ctx.globalCompositeOperation = 'source-over'
          raf = requestAnimationFrame(frame)
        }
        frame()
      })
      .catch(() => setFailed(true))

    return () => {
      stopped = true
      cancelAnimationFrame(raf)
    }
  }, [size])

  if (failed) {
    return (
      <span className="ps-dots" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
    )
  }
  return <canvas ref={ref} className="ps-orb" />
}
