'use client'

import { useEffect, useState } from 'react'
import { CalendarDays, Menu, PanelLeft, Plus, Search } from 'lucide-react'
import { useWatchlist } from '@/hooks/use-watchlist'
import { Brand } from './main-nav'
import { AccountMenu } from './account-menu'

export function Header({ onMenu, onToggle }: { onMenu: () => void; onToggle: () => void }) {
  const { setSearchOpen } = useWatchlist()
  const [date, setDate] = useState('')

  useEffect(() => {
    const updateDate = () => setDate(new Date().toLocaleDateString('en-US', {
      weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
    }))
    updateDate()
    const timer = window.setInterval(updateDate, 60_000)
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setSearchOpen(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.clearInterval(timer)
    }
  }, [setSearchOpen])

  return (
    <header className="sticky top-0 z-30 border-b bg-background/95 backdrop-blur-lg">
      <div className="mx-auto flex h-16 max-w-[1670px] items-center gap-3 px-4 sm:h-[72px] sm:gap-5 sm:px-7 xl:px-9">
        <button className="icon-button -ml-2 lg:hidden" aria-label="Open menu" onClick={onMenu}><Menu size={21} /></button>
        <div className="mr-auto max-[395px]:[&_a>span:last-child]:hidden sm:hidden"><Brand /></div>
        <button className="icon-button -ml-2 hidden lg:flex" title="Toggle sidebar" aria-label="Toggle sidebar" onClick={onToggle}>
          <PanelLeft size={19} />
        </button>
        <button
          aria-label="Search markets"
          aria-keyshortcuts="Control+k Meta+k"
          className="flex h-10 min-w-0 items-center justify-center gap-3 rounded-[10px] text-sm text-muted-foreground transition-colors hover:text-foreground max-sm:w-9 sm:mr-auto sm:w-[min(38vw,440px)] sm:border sm:bg-card sm:px-3.5 sm:hover:border-primary/50"
          onClick={() => setSearchOpen(true)}
        >
          <Search size={18} className="shrink-0" />
          <span className="hidden truncate sm:inline">Search stocks, forex or commodities</span>
          <kbd className="ml-auto hidden h-[22px] items-center rounded border bg-muted/60 px-1.5 font-sans text-xs leading-none sm:flex">⌘ K</kbd>
        </button>
        <span className="hidden shrink-0 items-center gap-2.5 text-[13px] text-muted-foreground xl:flex">
          <CalendarDays size={16} />{date}
        </span>
        <button className="primary-button max-sm:size-9 max-sm:px-0" aria-label="Add symbol" onClick={() => setSearchOpen(true)}>
          <Plus size={18} /><span className="hidden sm:inline">Add symbol</span>
        </button>
        <AccountMenu />
      </div>
    </header>
  )
}
