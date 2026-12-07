/**
 * GithubPage.tsx — 品牌与链接（设置中心 · 管理组 + Ctrl+K）
 *
 * ClawsNext 起步阶段还没有自有官网与公开仓库，硬编码指向别的项目属于假链接，
 * 因此这里只提供**用户可配**的官网 / GitHub 仓库入口：留空 = 不渲染任何外链，
 * 配了 = 指向用户自己的地址。
 *
 * 作者微信号是联系方式，与品牌外链无关，保留在此页。
 */
import { useState, type CSSProperties } from 'react'
import { useLanguage } from '../../locales'
import { IconExternalLink } from '../../ui/Icons'
import {
  loadBrandLinks,
  normalizeRepo,
  normalizeWebsite,
  repoLabel,
  saveBrandLinks,
  websiteLabel,
  type BrandLinks,
} from '../lib/branding'
import '../../styles/github-contributors.css'

/** 作者微信号：联系方式常量，经 i18n 占位符渲染（词条 `github.authorWechat`）。 */
const AUTHOR_WECHAT = 'mrpulorx2025'

export function GithubPage() {
  const { t } = useLanguage()
  const [links, setLinks] = useState<BrandLinks>(() => loadBrandLinks())
  const [editing, setEditing] = useState(false)
  const [draftWebsite, setDraftWebsite] = useState(links.website)
  const [draftRepo, setDraftRepo] = useState(links.repo)

  const commitLinks = () => {
    const next: BrandLinks = {
      website: normalizeWebsite(draftWebsite),
      repo: normalizeRepo(draftRepo),
    }
    saveBrandLinks(next)
    setLinks(next)
    setDraftWebsite(next.website)
    setDraftRepo(next.repo)
    setEditing(false)
  }

  return (
    <div className="github-page">
      <div className="github-page-head">
        <div className="github-page-title">{t('github.title')}</div>
        <p className="github-page-subtitle">{t('github.subtitle')}</p>
        <p className="github-page-intro">{t('github.intro')}</p>
        {links.website && (
          <a className="github-repo-entry" href={links.website} target="_blank" rel="noreferrer">
            <IconExternalLink size={13} />
            <span>{t('github.websiteEntry', websiteLabel(links.website))}</span>
          </a>
        )}
        {links.repo && (
          <a className="github-repo-entry" href={links.repo} target="_blank" rel="noreferrer">
            <IconExternalLink size={13} />
            <span>{t('github.repoEntry', repoLabel(links.repo))}</span>
          </a>
        )}
        <button
          type="button"
          className="github-links-toggle"
          onClick={() => setEditing(v => !v)}
          aria-expanded={editing}
        >
          {editing ? t('github.linksCancel') : t('github.linksConfigure')}
        </button>
        {editing && (
          <div className="github-links-form">
            <label className="github-links-row">
              <span className="github-links-label">{t('github.websiteLabel')}</span>
              <input
                className="github-links-input"
                value={draftWebsite}
                placeholder={t('github.websitePlaceholder')}
                onChange={e => setDraftWebsite(e.target.value)}
                spellCheck={false}
              />
            </label>
            <label className="github-links-row">
              <span className="github-links-label">{t('github.repoLabel')}</span>
              <input
                className="github-links-input"
                value={draftRepo}
                placeholder={t('github.repoPlaceholder')}
                onChange={e => setDraftRepo(e.target.value)}
                spellCheck={false}
              />
            </label>
            <div className="github-links-actions">
              <button type="button" className="github-links-save" onClick={commitLinks}>
                {t('github.linksSave')}
              </button>
            </div>
          </div>
        )}
        <p className="github-author-wechat">{t('github.authorWechat', AUTHOR_WECHAT)}</p>
      </div>
    </div>
  )
}
