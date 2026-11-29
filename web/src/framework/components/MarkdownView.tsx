import { memo } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { cn } from '@/lib/utils'

export interface MarkdownViewProps {
  /** GitHub 风格 Markdown 源文本（不渲染内嵌 HTML：react-markdown 默认按纯文本转义） */
  content: string
  className?: string
}

/**
 * 轻量 Markdown 渲染：AI 回复、公告摘要这类「模型/运营产出」的正文。
 * 手写元素样式（不走 typography 插件）：字号跟随容器，间距收紧到聊天气泡/正文的密度。
 * 代码块横向滚动、长串折行；链接一律新标签打开且不传 referrer。
 */
export const MarkdownView = memo(function MarkdownView({ content, className }: MarkdownViewProps) {
  return (
    <div className={cn('text-sm leading-relaxed [&>*:first-child]:mt-0 [&>*:last-child]:mb-0', className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ children, ...props }) => (
            <a {...props} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2">
              {children}
            </a>
          ),
          p: ({ children }) => <p className="my-2 whitespace-pre-wrap wrap-anywhere">{children}</p>,
          ul: ({ children }) => <ul className="my-2 list-disc ps-5 space-y-1">{children}</ul>,
          ol: ({ children }) => <ol className="my-2 list-decimal ps-5 space-y-1">{children}</ol>,
          li: ({ children }) => <li className="[&>p]:my-0">{children}</li>,
          h1: ({ children }) => <h3 className="my-3 text-base font-semibold">{children}</h3>,
          h2: ({ children }) => <h3 className="my-3 text-base font-semibold">{children}</h3>,
          h3: ({ children }) => <h4 className="my-2 text-sm font-semibold">{children}</h4>,
          h4: ({ children }) => <h5 className="my-2 text-sm font-semibold">{children}</h5>,
          h5: ({ children }) => <h5 className="my-2 text-sm font-semibold">{children}</h5>,
          h6: ({ children }) => <h6 className="my-2 text-sm font-semibold">{children}</h6>,
          strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
          em: ({ children }) => <em className="italic">{children}</em>,
          del: ({ children }) => <del className="line-through">{children}</del>,
          blockquote: ({ children }) => (
            <blockquote className="my-2 border-s-2 border-muted-foreground/30 ps-3 text-muted-foreground">{children}</blockquote>
          ),
          hr: () => <hr className="my-3 border-border" />,
          pre: ({ children }) => (
            <pre className="my-2 overflow-x-auto rounded-md bg-muted p-2.5 text-xs [overflow-wrap:anywhere] [&_code]:bg-transparent [&_code]:p-0">
              {children}
            </pre>
          ),
          code: ({ className, children, ...props }) => {
            // 代码块内的 code 由 pre 处理底色；行内 code 才上胶囊底
            const isBlock = /language-/.test(className ?? '') || String(children).includes('\n')
            if (isBlock) return <code className={cn('font-mono text-xs', className)} {...props}>{children}</code>
            return (
              <code className="rounded-sm bg-muted px-1 py-0.5 font-mono text-[0.85em] [overflow-wrap:anywhere]" {...props}>
                {children}
              </code>
            )
          },
          table: ({ children }) => (
            <div className="my-2 overflow-x-auto">
              <table className="w-full border-collapse text-xs">{children}</table>
            </div>
          ),
          thead: ({ children }) => <thead className="bg-muted/60">{children}</thead>,
          th: ({ children }) => <th className="border border-border px-2 py-1 text-start font-medium">{children}</th>,
          td: ({ children }) => <td className="border border-border px-2 py-1 align-top">{children}</td>,
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  )
})
