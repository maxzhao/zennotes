import { describe, expect, it } from 'vitest'
import { extractReplySuggestions, stripSuggestionsTail } from './suggestions'

describe('extractReplySuggestions', () => {
  it('extracts 1-4 tail-anchored suggestions split on the first pipe', () => {
    const raw = [
      '已完成修复。',
      '',
      '```maxa-suggestions',
      '跑全量测试 | 请运行全量测试并给出结果 | 含额外竖线',
      '- 提交代码 | 提交当前改动到 main 分支',
      '1. 继续下一项 | 继续处理下一个待办',
      '查看差异 | 运行 git diff 检查改动',
      '第五条 | 应该被截断丢弃',
      '```',
      '',
    ].join('\n')
    const out = extractReplySuggestions(raw, false)
    expect(out.body).toBe('已完成修复。')
    expect(out.suggestions).toEqual([
      { label: '跑全量测试', sendText: '请运行全量测试并给出结果 | 含额外竖线' },
      { label: '提交代码', sendText: '提交当前改动到 main 分支' },
      { label: '继续下一项', sendText: '继续处理下一个待办' },
      { label: '查看差异', sendText: '运行 git diff 检查改动' },
    ])
  })

  it('preserves mid-message and nested 4-backtick maxa-suggestions examples', () => {
    const mid = '说明：\n\n```maxa-suggestions\n示例 | 测试\n```\n\n正文继续。'
    expect(extractReplySuggestions(mid, false)).toEqual({ body: mid, suggestions: [] })

    const nested = '````markdown\n```maxa-suggestions\n示例 | 测试\n```\n````'
    expect(extractReplySuggestions(nested, false)).toEqual({ body: nested, suggestions: [] })
  })

  it('hides unclosed block and partial maxa- prefix during streaming without hiding mermaid', () => {
    const unclosed = '回复中…\n\n```maxa-suggestions\n继续 | 继续执行'
    expect(extractReplySuggestions(unclosed, true)).toEqual({ body: '回复中…', suggestions: [] })
    expect(stripSuggestionsTail('回复中…\n```maxa-', true)).toBe('回复中…')
    expect(stripSuggestionsTail('回复中…\n```maxa-sug', true)).toBe('回复中…')

    const mermaid = '图表：\n```mermaid\ngraph TD'
    expect(stripSuggestionsTail(mermaid, true)).toBe(mermaid)

    const closedStreaming = '完成。\n```maxa-suggestions\n继续 | 继续执行\n```'
    expect(extractReplySuggestions(closedStreaming, true)).toEqual({ body: '完成。', suggestions: [] })
  })

  it('degrades lines without pipe cleanly and strips empty fences silently', () => {
    const noPipe = '结果。\n```maxa-suggestions\n请帮我总结本轮所有修改并列出验证命令\n```'
    const out = extractReplySuggestions(noPipe, false)
    expect(out.body).toBe('结果。')
    expect(out.suggestions).toEqual([
      { label: '请帮我总结本轮所有修…', sendText: '请帮我总结本轮所有修改并列出验证命令' },
    ])

    const empty = '结果。\n```maxa-suggestions\n   \n```'
    expect(extractReplySuggestions(empty, false)).toEqual({ body: '结果。', suggestions: [] })
  })
})
