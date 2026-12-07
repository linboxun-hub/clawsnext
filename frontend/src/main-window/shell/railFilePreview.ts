import { useSyncExternalStore } from 'react'
import { openRailPanel } from './railRegistry'

/**
 * Agent 文件预览的唯一路径入口。
 * 聊天、外部 Agent 报告、文件树都写这里；RightRail 负责打开 files tab，
 * RailFilesPanel 负责渲染。避免再出现“有的点击全屏、有的点击侧板”。
 */
let previewPath: string | null = null
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of [...listeners]) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function getSnapshot(): string | null {
  return previewPath
}

export function openRailFile(path: string): void {
  previewPath = path
  emit()
  openRailPanel('files')
}

export function closeRailFile(): void {
  if (previewPath === null) return
  previewPath = null
  emit()
}

export function useRailFilePreview(): string | null {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}
