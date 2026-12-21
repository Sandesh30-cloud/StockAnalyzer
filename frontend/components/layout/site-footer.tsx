import { APP_NAME } from '@/lib/brand'

export function SiteFooter() {
  return (
    <footer className="mx-auto flex w-full max-w-[1670px] flex-wrap justify-between gap-2 px-4 pb-6 text-xs text-muted-foreground sm:px-7 xl:px-9">
      <span>Yahoo Finance &amp; Biquote · Quotes may be delayed</span>
      <span>{APP_NAME} · For research purposes only</span>
    </footer>
  )
}
