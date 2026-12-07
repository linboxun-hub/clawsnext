import { useCallback, useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import { relaunch } from '@tauri-apps/plugin-process'
import { wfGateStatus } from '../lib/api'
import { loadUpdateSource } from '../lib/branding'

/** 等主窗口就绪后再检查，避免与启动初始化争用网络；每次启动只自动检查一次。 */
const STARTUP_DELAY_MS = 5_000
/** 每个端点的超时会触发 updater 的下一镜像降级，不能依赖其默认无限等待。 */
const CHECK_TIMEOUT_MS = 10_000
/** 下载允许慢速链路，但整体等待有上限；连续十秒无进度时显示停滞提示。 */
const DOWNLOAD_TIMEOUT_MS = 600_000
const STALL_MS = 10_000
const DISMISSED_VERSION_KEY = 'clawsnext:update-dismissed-version'

/** Rust 侧下载进度事件（累计字节）。 */
const PROGRESS_EVENT = 'clawsnext-update-progress'

type Status =
  'idle' | 'checking' | 'available' | 'latest' | 'downloading' | 'error' | 'unconfigured'

/**
 * 更新信息（Rust command 返回）。
 * `configured=false` 表示用户没有配置更新源 —— 应用**完全不检查更新**，
 * 这不是错误，界面应引导去配置而不是显示"检查失败"。
 */
interface UpdateInfo {
  configured: boolean
  available: boolean
  version: string
  currentVersion: string
  body: string
}

interface UpdateState {
  status: Status
  update: UpdateInfo | null
  progress: number
  stalled: boolean
  error: unknown
  downloaded: boolean
  installGuard: 'busy' | 'unavailable' | null
}

/** 仅记住用户延后的版本；存储不可用时仍允许本次窗口内收起提示。 */
function readDismissedVersion(): string | null {
  try {
    return localStorage.getItem(DISMISSED_VERSION_KEY)
  } catch {
    return null
  }
}

/**
 * 主窗口持有更新状态，启动检查、提示条和手动更新页共用同一份结果。
 *
 * 更新源是**用户自配**的（ClawsNext 没有官方更新服务器）。检查与安装都走
 * Rust 侧 command，把 endpoint / pubkey 一并传下去 —— 编译期的 updater 端点
 * 指向不可解析的保留域名，任何走编译期路径的调用都不会外联到别的项目。
 */
export function useAppUpdate(ready: boolean, executionBusy = false) {
  const [state, setState] = useState<UpdateState>({
    status: 'idle',
    update: null,
    progress: 0,
    stalled: false,
    error: null,
    downloaded: false,
    installGuard: null,
  })
  const [dismissedVersion, setDismissedVersion] = useState(readDismissedVersion)
  const alive = useRef(false)
  const busy = useRef(false)
  const checked = useRef(false)
  const current = useRef<UpdateInfo | null>(null)
  const downloaded = useRef(false)
  const taskBusy = useRef(executionBusy)
  taskBusy.current = executionBusy
  const stallTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const publish = useCallback((patch: Partial<UpdateState>) => {
    if (alive.current) setState(previous => ({ ...previous, ...patch }))
  }, [])

  const clearStallTimer = useCallback(() => {
    if (stallTimer.current !== null) clearTimeout(stallTimer.current)
    stallTimer.current = null
  }, [])

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      clearStallTimer()
      current.current = null
    }
  }, [clearStallTimer])

  const checkVersion = useCallback(async () => {
    if (busy.current || !alive.current) return
    checked.current = true
    busy.current = true
    publish({ status: 'checking', error: null })
    try {
      const source = loadUpdateSource()
      if (!source.endpoint) {
        // 未配置更新源：不检查、不报错，界面引导用户自配。
        current.current = null
        publish({ update: null, status: 'unconfigured', downloaded: false, installGuard: null })
        return
      }
      const found = await invoke<UpdateInfo>('check_app_update', {
        endpoint: source.endpoint,
        pubkey: source.pubkey,
      })
      if (!alive.current) return
      current.current = found
      downloaded.current = false
      publish({
        update: found,
        status: found.available ? 'available' : 'latest',
        downloaded: false,
        installGuard: null,
      })
    } catch (error) {
      /** 后台失败不会弹窗；用户打开更新页时仍能查看原因并手动重试。 */
      publish({ status: 'error', error })
    } finally {
      busy.current = false
    }
  }, [publish])

  useEffect(() => {
    if (!ready || !('__TAURI_INTERNALS__' in window) || checked.current) return
    const timer = setTimeout(() => {
      if (!checked.current) void checkVersion()
    }, STARTUP_DELAY_MS)
    return () => clearTimeout(timer)
  }, [ready, checkVersion])

  /** 后端全局闸门同时覆盖 Agent 执行/收尾和独立工作流；下载前后各复查一次。 */
  const ensureIdle = useCallback(async () => {
    if (!alive.current) return false
    if (taskBusy.current) {
      publish({ status: 'available', installGuard: 'busy' })
      return false
    }
    try {
      const execution = await wfGateStatus()
      if (!alive.current) return false
      if (
        !execution ||
        typeof execution.locked !== 'boolean' ||
        !['idle', 'agent', 'workflow'].includes(execution.reason)
      ) {
        publish({ status: 'available', installGuard: 'unavailable' })
        return false
      }
      if (execution.locked || execution.reason !== 'idle' || taskBusy.current) {
        publish({ status: 'available', installGuard: 'busy' })
        return false
      }
      return true
    } catch {
      /** 无法确认空闲时不执行安装；用户可稍后再次点击，不自动重启。 */
      publish({ status: 'available', installGuard: 'unavailable' })
      return false
    }
  }, [publish])

  const install = useCallback(async () => {
    if (busy.current || !alive.current || taskBusy.current) return
    if (!current.current?.available) return
    busy.current = true
    const bump = () => {
      clearStallTimer()
      if (!alive.current) return
      publish({ stalled: false })
      stallTimer.current = setTimeout(() => publish({ stalled: true }), STALL_MS)
    }
    let unlisten: UnlistenFn | null = null
    try {
      publish({ installGuard: null })
      if (!(await ensureIdle())) return
      publish({
        status: 'downloading',
        progress: downloaded.current ? 100 : 0,
        stalled: false,
        error: null,
      })
      bump()

      const source = loadUpdateSource()
      // 进度由 Rust 侧累加后广播（累计字节），这里只负责换算百分比。
      unlisten = await listen<{ downloaded: number; total: number | null }>(
        PROGRESS_EVENT,
        event => {
          bump()
          const { downloaded: bytes, total } = event.payload
          publish({
            progress: total ? Math.min(100, (bytes / total) * 100) : 0,
          })
        },
      )

      await invoke('install_app_update', {
        endpoint: source.endpoint,
        pubkey: source.pubkey,
      })
      downloaded.current = true
      publish({ downloaded: true, progress: 100 })
      clearStallTimer()
      publish({ stalled: false })
      if (!(await ensureIdle())) return
      await relaunch()
    } catch (error) {
      publish({ status: 'error', error })
    } finally {
      if (unlisten) unlisten()
      clearStallTimer()
      publish({ stalled: false })
      busy.current = false
    }
  }, [publish, clearStallTimer, ensureIdle])

  const dismissNotice = () => {
    const version = state.update?.version
    if (!version) return
    setDismissedVersion(version)
    try {
      localStorage.setItem(DISMISSED_VERSION_KEY, version)
    } catch {
      /** 持久化失败不影响更新与本次窗口内的延后选择。 */
    }
  }

  return {
    ...state,
    installBlocked: executionBusy,
    installGuard: executionBusy ? ('busy' as const) : state.installGuard,
    noticeDismissed: state.update?.version === dismissedVersion,
    dismissNotice,
    checkVersion,
    install,
  }
}

export type AppUpdate = ReturnType<typeof useAppUpdate>
