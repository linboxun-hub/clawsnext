// 品牌外链配置 —— 官网 / GitHub 仓库
//
// 发布仓库为 https://github.com/linboxun-hub/clawsnext。官网地址仍由用户配置：
// 留空 = 不渲染外链入口，配了 = 指向用户自己的地址。贡献者名单是社区贡献史，
// 与品牌外链无关，独立保留。

const LS_WEBSITE = 'clawsnext_brand_website'
const LS_REPO = 'clawsnext_brand_repo'

export interface BrandLinks {
  /** 官网地址，如 https://clawsnext.dev —— 空串 = 未配置 */
  website: string
  /** GitHub 仓库，owner/name 或完整 URL —— 空串 = 未配置 */
  repo: string
}

const EMPTY: BrandLinks = { website: '', repo: '' }

export function loadBrandLinks(): BrandLinks {
  try {
    // 读取时同样走归一化：存进来的可能是手填的 owner/repo 或裸域名，
    // 直接用会产出坏 href（相对路径 / 缺协议）。
    return {
      website: normalizeWebsite(localStorage.getItem(LS_WEBSITE) || ''),
      repo: normalizeRepo(localStorage.getItem(LS_REPO) || ''),
    }
  } catch {
    return EMPTY
  }
}

export function saveBrandLinks(links: BrandLinks): void {
  try {
    if (links.website) localStorage.setItem(LS_WEBSITE, links.website)
    else localStorage.removeItem(LS_WEBSITE)
    if (links.repo) localStorage.setItem(LS_REPO, links.repo)
    else localStorage.removeItem(LS_REPO)
  } catch {
    /* noop */
  }
}

/** 官网：补 https:// 前缀；非法值返回空串（宁可不显示，也不给一个坏链接） */
export function normalizeWebsite(raw: string): string {
  const v = raw.trim()
  if (!v) return ''
  if (/^https?:\/\//i.test(v)) return v
  if (/^[\w.-]+\.[a-z]{2,}(\/|$)/i.test(v)) return `https://${v}`
  return ''
}

/** 仓库：owner/name → https://github.com/owner/name；也接受完整 URL */
export function normalizeRepo(raw: string): string {
  const v = raw.trim().replace(/\/+$/, '')
  if (!v) return ''
  if (/^https?:\/\//i.test(v)) return v
  if (/^[\w.-]+\/[\w.-]+$/.test(v)) return `https://github.com/${v}`
  return ''
}

/** 展示用：owner/name（从 URL 里抽），抽不出就返回原串 */
export function repoLabel(raw: string): string {
  const v = raw.trim().replace(/\/+$/, '')
  const m = v.match(/^https?:\/\/github\.com\/([^/]+\/[^/]+)/i)
  if (m) return m[1]
  return v
}

/** 展示用：官网的主机名（去掉 www.） */
export function websiteLabel(raw: string): string {
  const v = raw
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '')
  return v.replace(/^www\./i, '')
}

// ── 更新源配置 ────────────────────────────────────────────────────────────
//
// ClawsNext **没有**自己的更新服务器，因此更新源必须是用户自配的：
//   * 编译期的 updater.endpoints 指向 `.invalid` 保留域名（永不可解析），
//     任何走编译期路径的检查都只会失败，不会外联到上游项目；
//   * 真正可用的检查/下载/安装走 Rust 侧 command，endpoint + pubkey 由用户填。
//
// 不配 = 应用**完全不检查更新**（不是"检查失败"），界面会明确说明原因。

const LS_UPDATE_ENDPOINT = 'clawsnext_update_endpoint'
const LS_UPDATE_PUBKEY = 'clawsnext_update_pubkey'

export interface UpdateSource {
  /** 更新清单地址（latest.json）—— 空串 = 未配置 */
  endpoint: string
  /** minisign 公钥（base64）—— 空串 = 沿用编译期公钥 */
  pubkey: string
}

const EMPTY_UPDATE: UpdateSource = { endpoint: '', pubkey: '' }

export function loadUpdateSource(): UpdateSource {
  try {
    return {
      endpoint: normalizeUpdateEndpoint(localStorage.getItem(LS_UPDATE_ENDPOINT) || ''),
      pubkey: (localStorage.getItem(LS_UPDATE_PUBKEY) || '').trim(),
    }
  } catch {
    return EMPTY_UPDATE
  }
}

export function saveUpdateSource(source: UpdateSource): UpdateSource {
  const next: UpdateSource = {
    endpoint: normalizeUpdateEndpoint(source.endpoint),
    pubkey: source.pubkey.trim(),
  }
  try {
    if (next.endpoint) localStorage.setItem(LS_UPDATE_ENDPOINT, next.endpoint)
    else localStorage.removeItem(LS_UPDATE_ENDPOINT)
    if (next.pubkey) localStorage.setItem(LS_UPDATE_PUBKEY, next.pubkey)
    else localStorage.removeItem(LS_UPDATE_PUBKEY)
  } catch {
    /* noop */
  }
  return next
}

/** 更新源地址：补 https:// 前缀；必须是 http(s) URL 才认 */
export function normalizeUpdateEndpoint(raw: string): string {
  const v = raw.trim()
  if (!v) return ''
  if (!/^https?:\/\//i.test(v)) return ''
  try {
    // eslint-disable-next-line no-new
    new URL(v)
    return v
  } catch {
    return ''
  }
}
