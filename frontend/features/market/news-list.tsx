'use client'

import { ExternalLink } from 'lucide-react'
import { useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import type { NewsArticle } from '@/types/news'

function HeadlineImage({ src }: { src: string }) {
  const [failed, setFailed] = useState(false)
  if (failed) return null
  return <img className="size-14 shrink-0 rounded-lg object-cover sm:h-16 sm:w-[84px]" loading="lazy" src={src} alt="" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
}

export function NewsList({ articles, compact = false }: { articles: NewsArticle[]; compact?: boolean }) {
  if (!articles.length) return <p className="py-12 text-center text-sm text-muted-foreground">No recent headlines for this symbol.</p>
  return (
    <div className="divide-y">
      {articles.map(article => {
        const date = Date.parse(article.publishedAt ?? '')
        return (
          <a key={article.url} href={article.url} target="_blank" rel="noreferrer"
            className="group flex items-center gap-4 py-4 first:pt-0 last:pb-0">
            {article.thumbnail && <HeadlineImage src={article.thumbnail} />}
            <div className="min-w-0 flex-1">
              <div className="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                {article.provider}
                {Number.isFinite(date) && (
                  <time dateTime={article.publishedAt}>
                    {article.provider && '· '}{new Date(date).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
                  </time>
                )}
                {!compact && article.sentiment && (
                  <Badge variant={article.sentiment === 'Positive' ? 'success' : article.sentiment === 'Negative' ? 'destructive' : 'secondary'}>
                    {article.sentiment}
                  </Badge>
                )}
              </div>
              <h3 className={cn('font-medium leading-snug group-hover:text-primary', compact && 'line-clamp-2 text-sm')}>{article.title}</h3>
              {!compact && article.description && (
                <p className="mt-2 line-clamp-2 text-sm text-muted-foreground">{article.description}</p>
              )}
            </div>
            <ExternalLink size={15} className="shrink-0 text-muted-foreground group-hover:text-primary max-sm:hidden" />
          </a>
        )
      })}
    </div>
  )
}
