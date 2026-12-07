/**
 * 右侧「浏览器」面板。
 *
 * 面板本身是 iframe + 地址栏（见 RailBrowserPanel.tsx 顶部：为什么不是真浏览器）。
 * 这里重点钉 **URL 规范化**——它是面板唯一的安全边界：
 * `javascript:` / `data:` / `file:` 之类的伪协议必须被拒，裸域名才补 https://。
 * 判据是纯函数，单独导出来测（组件里的 useState 不值得为它挂整个面板）。
 */
import { describe, expect, it } from 'vitest'
import { normalizeUrl } from '../main-window/shell/panels/RailBrowserPanel'

describe('浏览器面板 URL 规范化', () => {
  it('http(s) 原样通过', () => {
    expect(normalizeUrl('https://example.com')).toBe('https://example.com')
    expect(normalizeUrl('http://localhost:5174/')).toBe('http://localhost:5174/')
    expect(normalizeUrl('  https://a.b/c?d=1  ')).toBe('https://a.b/c?d=1')
  })

  it('preview:// 本地文件原样通过', () => {
    expect(normalizeUrl('preview://index.html')).toBe('preview://index.html')
  })

  it('裸域名补 https://', () => {
    expect(normalizeUrl('example.com')).toBe('https://example.com')
    expect(normalizeUrl('kns.cnki.net')).toBe('https://kns.cnki.net')
    expect(normalizeUrl('example.com/a/b?c=1')).toBe('https://example.com/a/b?c=1')
  })

  it('localhost 带端口也补协议', () => {
    expect(normalizeUrl('localhost:5174')).toBe('https://localhost:5174')
    expect(normalizeUrl('localhost')).toBe('https://localhost')
  })

  it('拒绝伪协议与危险 scheme', () => {
    // 这些是安全红线：放进 iframe src 会执行代码或读到本地文件
    expect(normalizeUrl('javascript:alert(1)')).toBeNull()
    expect(normalizeUrl('data:text/html,<script>alert(1)</script>')).toBeNull()
    expect(normalizeUrl('file:///C:/Windows/System32')).toBeNull()
    expect(normalizeUrl('vbscript:msgbox')).toBeNull()
    expect(normalizeUrl('about:blank')).toBeNull()
  })

  it('空 / 纯空白拒绝', () => {
    expect(normalizeUrl('')).toBeNull()
    expect(normalizeUrl('   ')).toBeNull()
  })

  it('不像域名的裸词拒绝（不猜成搜索）', () => {
    // 面板没有搜索能力，把 "你好" 补成 https://你好 只会得到一个错误页
    expect(normalizeUrl('你好')).toBeNull()
    expect(normalizeUrl('数字金融')).toBeNull()
    expect(normalizeUrl('justwords')).toBeNull()
  })
})
