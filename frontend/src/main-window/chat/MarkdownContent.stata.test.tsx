import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import MarkdownContent from './MarkdownContent'

describe('Stata 代码预览', () => {
  it('高亮命令、注释、字符串与本地宏', () => {
    const code = '* comment\nregress wage educ\nlocal x "hello"\ndisplay `x\''
    const { container } = render(
      <MarkdownContent content={`\`\`\`stata\n${code}\n\`\`\``} />,
    )

    expect(container.querySelector('.token-comment')?.textContent).toBe('* comment')
    expect(container.querySelector('.token-keyword')?.textContent).toBe('regress')
    expect(container.querySelector('.token-string')?.textContent).toBe('"hello"')
    expect(container.querySelector('.token-variable')?.textContent).toBe('`x\'')
  })

  it('do / ado / smcl 语言标记复用 Stata 高亮', () => {
    for (const lang of ['do', 'ado', 'smcl']) {
      const { container, unmount } = render(
        <MarkdownContent content={`\`\`\`${lang}\nregress y x\n\`\`\``} />,
      )
      expect(container.querySelector('.token-keyword')?.textContent).toBe('regress')
      unmount()
    }
  })
})
