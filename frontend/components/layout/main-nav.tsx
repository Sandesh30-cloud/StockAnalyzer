'use client'

import { APP_NAME, STORAGE_NAMESPACE } from '@/lib/brand'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useState } from 'react'
import { Moon, Sun, X } from 'lucide-react'
import { useWatchlist } from '@/hooks/use-watchlist'
import { NAV_GROUPS } from '@/lib/navigation/sections'
import { cn } from '@/lib/utils'

function ThemeSwitch({ compact }: { compact: boolean }) {
  const [dark, setDark] = useState(true)

  useEffect(() => setDark(document.documentElement.classList.contains('dark')), [])

  function setTheme(next: boolean) {
    document.documentElement.classList.toggle('dark', next)
    setDark(next)
    try {
      localStorage.setItem(STORAGE_NAMESPACE + '.theme', next ? 'dark' : 'light')
    } catch {
      // The selected theme still applies for this session.
    }
  }

  if (compact) {
    return (
      <button className="icon-button mx-auto" aria-label="Switch theme" onClick={() => setTheme(!dark)}>
        {dark ? <Sun size={18} /> : <Moon size={18} />}
      </button>
    )
  }

  return (
    <div className="grid grid-cols-2 gap-1 rounded-xl border bg-background p-1" role="group" aria-label="Theme">
      {[{ label: 'Light', Icon: Sun }, { label: 'Dark', Icon: Moon }].map(({ label, Icon }) => (
        <button
          key={label}
          aria-pressed={dark === (label === 'Dark')}
          onClick={() => setTheme(label === 'Dark')}
          className="flex h-8 items-center justify-center gap-2 rounded-lg text-[13px] font-medium text-muted-foreground transition-colors hover:text-foreground aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-sm dark:aria-pressed:bg-muted"
        >
          <Icon size={15} />{label}
        </button>
      ))}
    </div>
  )
}

export function Brand({ compact = false, onClick }: { compact?: boolean; onClick?: () => void }) {
  return (
    <Link href="/" onClick={onClick} aria-label={APP_NAME} title={APP_NAME} className="inline-flex items-center gap-2.5">
      <span className="flex h-7 -skew-x-[14deg] items-end gap-[3px] px-1 pb-0.5" aria-hidden>
        <i className="h-3 w-[6px] rounded-[1.5px] bg-[#5265ff]" />
        <i className="h-[19px] w-[6px] rounded-[1.5px] bg-[#7181ff]" />
        <i className="h-[26px] w-[6px] rounded-[1.5px] bg-[#97a3ff]" />
      </span>
      {!compact && <span className="text-[18px] font-bold tracking-[0.085em]">{APP_NAME}</span>}
    </Link>
  )
}

export function MainNav({ compact = false, onClose }: { compact?: boolean; onClose?: () => void }) {
  const pathname = usePathname()
  const { selectedStocks } = useWatchlist()
  return (
    <div className="flex h-full flex-col overflow-y-auto bg-sidebar">
      <div className={cn('flex h-[72px] shrink-0 items-center justify-between px-6', compact && 'justify-center px-0')}>
        <Brand compact={compact} onClick={onClose} />
        {onClose && <button className="icon-button" aria-label="Close menu" onClick={onClose}><X size={19} /></button>}
      </div>
      <nav aria-label="Main" className={cn('flex-1 space-y-8 px-4 py-6', compact && 'px-3')}>
        {NAV_GROUPS.map(group => (
          <div key={group.title}>
            <p className={cn('mb-3 px-3 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted-foreground/85', compact && 'sr-only')}>
              {group.title}
            </p>
            <ul className="space-y-1">
              {group.items.map(({ href, label, icon: Icon }) => (
                <li key={href}>
                  <Link
                    href={href}
                    title={compact ? label : undefined}
                    aria-label={label}
                    aria-current={pathname === href ? 'page' : undefined}
                    onClick={onClose}
                    className={cn(
                      'flex h-10 items-center gap-3 rounded-[9px] px-3 text-[14px] font-medium transition-colors',
                      compact && 'justify-center',
                      pathname === href
                        ? 'bg-primary/15 text-primary'
                        : 'text-muted-foreground hover:bg-muted/75 hover:text-foreground',
                    )}
                  >
                    <Icon size={18} strokeWidth={1.8} />
                    {!compact && label}
                    {!compact && href === '/search' && selectedStocks.length > 0 && (
                      <span className="ml-auto rounded-md bg-muted px-1.5 text-xs leading-5">{selectedStocks.length}</span>
                    )}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
      <div className="flex flex-col px-4 pt-4 pb-6">
        <ThemeSwitch compact={compact} />
      </div>
    </div>
  )
}
