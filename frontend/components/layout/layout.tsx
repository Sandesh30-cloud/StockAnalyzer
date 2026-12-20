'use client'

import { useState } from 'react'
import { usePathname } from 'next/navigation'
import * as Dialog from '@radix-ui/react-dialog'
import { SWRConfig } from 'swr'
import { Header } from './header'
import { MainNav } from './main-nav'
import { SiteFooter } from './site-footer'
import { SymbolSearch } from '@/components/ui/symbol-search'
import { cn } from '@/lib/utils'

export function Layout({ children }: { children: React.ReactNode }) {
  const terminal = ['/stock-selection', '/intraday'].includes(usePathname())
  const [compactNav, setCompact] = useState(false)
  const [compactTerminal, setCompactTerminal] = useState(true)
  const compact = terminal ? compactTerminal : compactNav
  const [menu, setMenu] = useState(false)
  return (
    <SWRConfig value={{ revalidateOnFocus: false, errorRetryCount: 2, dedupingInterval: 10000 }}>
      <a href="#main" className="sr-only z-50 rounded bg-card focus:fixed focus:top-3 focus:left-3 focus:not-sr-only focus:p-3">Skip to content</a>
      <aside className={cn('fixed inset-y-0 left-0 hidden border-r lg:block', compact ? 'w-[72px]' : 'w-[212px] xl:w-[228px]')}>
        <MainNav compact={compact} />
      </aside>
      <Dialog.Root open={menu} onOpenChange={setMenu}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-black/55" />
          <Dialog.Content aria-describedby={undefined} className="fixed inset-y-0 left-0 z-50 w-[min(85vw,280px)] border-r outline-none">
            <Dialog.Title className="sr-only">Navigation</Dialog.Title>
            <MainNav onClose={() => setMenu(false)} />
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      <div className={cn('flex min-h-dvh flex-col', compact ? 'lg:ml-[72px]' : 'lg:ml-[212px] xl:ml-[228px]')}>
        <Header onMenu={() => setMenu(true)} onToggle={() => terminal ? setCompactTerminal(!compact) : setCompact(!compact)} />
        <main id="main" className={cn('mx-auto w-full flex-1', terminal ? 'max-w-[1900px] p-3 sm:p-4' : 'max-w-[1670px] px-4 py-5 sm:px-7 sm:py-7 xl:px-9')}>
          {children}
        </main>
        <SiteFooter />
      </div>
      <SymbolSearch />
    </SWRConfig>
  )
}
