import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { GithubPage } from './GithubPage'

/**
 * GithubPage — 品牌与链接页
 *
 * 契约只覆盖**用户可配的官网 / GitHub 仓库入口**：
 *   未配置 → 不渲染任何外链（ClawsNext 起步阶段没有自有站点，摆指向别的项目的
 *            硬编码链接属于假链接）；
 *   已配置 → 渲染 chip，指向用户自己的地址，外链一律新窗口 + noreferrer。
 *
 * 贡献者名单已于品牌独立化时清零 —— 名单数据（pages/githubContributors.ts）
 * 整体删除，本页不再渲染头像墙与发布轮次，下面的用例把这条钉住。
 */
describe('GithubPage 品牌与链接', () => {
  beforeEach(() => {
    // 品牌外链配置存在 localStorage：每个用例从「未配置」起
    localStorage.removeItem('clawsnext_brand_website')
    localStorage.removeItem('clawsnext_brand_repo')
  })

  it('未配置时不渲染官网/仓库外链（不留指向无关站点的假链接）', () => {
    render(<GithubPage />)

    expect(screen.queryByRole('link', { name: /官方网站/ })).toBeNull()
    expect(screen.queryByRole('link', { name: /打开仓库/ })).toBeNull()
    // 配置入口仍然在 —— 用户得有地方填
    expect(screen.getByRole('button', { name: /配置官网与仓库/ })).toBeInTheDocument()
  })

  it('配置后：官网与仓库入口指向用户自己的地址（新窗口 + noreferrer）', () => {
    localStorage.setItem('clawsnext_brand_website', 'https://clawsnext.dev')
    localStorage.setItem('clawsnext_brand_repo', 'acme/clawsnext')
    render(<GithubPage />)

    const siteLink = screen.getByRole('link', { name: /官方网站/ })
    expect(siteLink).toHaveAttribute('href', 'https://clawsnext.dev')
    expect(siteLink).toHaveAttribute('target', '_blank')
    expect(siteLink).toHaveAttribute('rel', 'noreferrer')

    const repoLink = screen.getByRole('link', { name: /打开仓库/ })
    expect(repoLink).toHaveAttribute('href', 'https://github.com/acme/clawsnext')
    expect(repoLink).toHaveAttribute('target', '_blank')
    expect(repoLink).toHaveAttribute('rel', 'noreferrer')
  })

  it('标题下说明栏：说明文案与配置入口同属页头说明栏', () => {
    const { container } = render(<GithubPage />)

    const intro = screen.getByText(/在这里配置 ClawsNext 的官网与 GitHub 仓库/)
    expect(intro).toHaveClass('github-page-intro')
    const head = container.querySelector('.github-page-head')
    expect(head).not.toBeNull()
    expect(head?.contains(intro)).toBe(true)
    expect(head?.contains(screen.getByRole('button', { name: /配置官网与仓库/ }))).toBe(true)
    expect(container.querySelector('.github-page-foot .github-repo-entry')).toBeNull()
  })

  it('贡献者名单已清零：不再渲染头像墙与发布轮次', () => {
    const { container } = render(<GithubPage />)

    expect(container.querySelector('.github-contributor-stack')).toBeNull()
    expect(container.querySelector('.github-rounds')).toBeNull()
    expect(container.querySelector('.github-round')).toBeNull()
    expect(container.querySelector('.github-avatar')).toBeNull()
  })

  it('作者微信联系方式保留（与品牌外链无关）', () => {
    render(<GithubPage />)
    expect(screen.getByText(/作者微信/)).toBeInTheDocument()
  })
})
