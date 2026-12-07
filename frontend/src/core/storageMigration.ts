// localStorage 品牌键迁移 —— nuphus* 前缀 → clawsnext* 前缀
//
// ClawsNext 品牌独立化时，localStorage 的键名从前缀 nuphus 换成 clawsnext
// （nuphus_theme / nuphus_language / nuphus_rel_assistant …共 40 余个）。
//
// 为什么不改 identifier：Tauri 的 identifier 决定 WebView2 的用户数据目录，
// 改了 identifier = 换一个全新的浏览器 profile = **全部 localStorage 直接消失**，
// 而且没有可靠的搬运通道。因此 identifier 保持 com.nuphus.app，
// 改为「同一个 profile 内把键改名」—— 用户的主题、语言、关系、侧栏状态全部保留。
//
// 迁移是**幂等**的：跑过一次之后没有旧键，第二次直接空转。
// 只搬键不改值；目标键已存在时以目标键为准（不覆盖用户在新键上写的新值）。

/** 旧前缀 → 新前缀（按索引配对） */
const PREFIX_PAIRS: Array<[string, string]> = [
  ['nuphus.', 'clawsnext.'],
  ['nuphus:', 'clawsnext:'],
  ['nuphus_', 'clawsnext_'],
]

/**
 * 特例映射：键名不是单纯的前缀替换（源码里新键是 `clawsnext_avatar`，
 * 而旧键是 `nuphus_nuphus_avatar` —— 旧名里带了两段）。
 */
const EXACT_MAP: Record<string, string> = {
  nuphus_nuphus_avatar: 'clawsnext_avatar',
}

/** 迁移标记：已迁移过就不重复扫（省掉每次启动的 localStorage 全量遍历） */
const MIGRATION_FLAG = 'clawsnext_storage_migrated_v1'

export function migrateBrandStorage(): void {
  try {
    if (localStorage.getItem(MIGRATION_FLAG) === '1') return

    const keys: string[] = []
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)
      if (k) keys.push(k)
    }

    let moved = 0
    for (const key of keys) {
      const target = resolveTarget(key)
      if (!target) continue
      // 目标已存在 → 保留目标值，只清旧键
      if (localStorage.getItem(target) === null) {
        const value = localStorage.getItem(key)
        if (value !== null) localStorage.setItem(target, value)
      }
      localStorage.removeItem(key)
      moved++
    }

    localStorage.setItem(MIGRATION_FLAG, '1')
    if (moved > 0) {
      console.info(`[brand] migrated ${moved} localStorage keys to clawsnext*`)
    }
  } catch {
    /* localStorage 不可用（隐私模式 / 配额满）→ 迁移跳过，不影响启动 */
  }
}

function resolveTarget(key: string): string | null {
  const exact = EXACT_MAP[key]
  if (exact) return exact
  for (const [oldPrefix, newPrefix] of PREFIX_PAIRS) {
    if (key.startsWith(oldPrefix)) {
      return newPrefix + key.slice(oldPrefix.length)
    }
  }
  return null
}
