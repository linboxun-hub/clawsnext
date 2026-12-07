import React from 'react'

/**
 * 流式期的轻量正文渲染（2026-11-21）。
 *
 * 问题：完整 Markdown 渲染器拿到的是「拼接后的全文」，内容一变 memo 即失效，
 * 正则切块 / 表格 / 列表 / 行内代码全量重跑。一条 2000 字的答复到后段时，
 * 每个 token 都在重解析 2000 字——这是流式越到后面越卡的直接原因。
 *
 * 这里只做流式期间的分段显示：`\n\n` 分段、段内单 `\n` 断行，不动 Markdown。
 * 执行完成（`execution_completed`）后由 ChatPanel 换回完整 MarkdownContent，
 * 终态外观与今天完全一致，只有流式过程中的字形是渐进出现的。
 *
 * 取舍：流式期间表格 / 代码块 / 列表标记会以纯文本形态出现（半截 markdown 语法）。
 * 这比每 token 重解析全文更可接受——而且大多数 markdown 语法在未闭合时本来就
 * 不该被渲染（表格差一行、代码块没闭合都是常态）。
 */
const StreamingPlain = React.memo(function StreamingPlain({
  content,
}: {
  content: string
}) {
  const normalized = content.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const blocks = normalized.split(/\n{2,}/)
  return (
    <>
      {blocks.map((block, i) => (
        <p className="stream-plain-para" key={i}>
          {block.split('\n').map((line, j) => (
            <span className="stream-plain-line" key={j}>
              {line}
            </span>
          ))}
        </p>
      ))}
    </>
  )
})

export default StreamingPlain
