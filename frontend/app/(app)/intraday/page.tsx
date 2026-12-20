'use client'

import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { Suspense, useState } from 'react'
import { ArrowUpRight, CircleHelp, Search, X } from 'lucide-react'
import useSWR from 'swr'
import { Skeleton } from '@/components/ui/skeleton'
import { OptionChain } from '@/features/intraday/option-chain'
import { SessionPanel } from '@/features/intraday/session-panel'
import { shortSymbol } from '@/features/order-blocks/types'
import { endpoints } from '@/lib/api/endpoints'
import { marketPolling, swrFetcher } from '@/lib/api/client'

const indices = ['NIFTY', 'BANKNIFTY']

function StockPicker({ stocks, symbol, choose }: { stocks: string[]; symbol: string; choose: (s: string) => void }) {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [cursor, setCursor] = useState(0)
  const term = query.trim().toUpperCase()
  const names = stocks.filter(s => shortSymbol(s).includes(term) || s === term).sort((a, b) =>
    Number(b.startsWith(term)) - Number(a.startsWith(term)) || a.localeCompare(b))
  const current = symbol.endsWith('.NS') ? shortSymbol(symbol) : ''
  function select(value: string) {
    choose(value)
    setQuery('')
    setOpen(false)
    setCursor(0)
  }
  return (
    <form className="relative flex h-9 min-w-0 items-center gap-2 rounded-lg border bg-card px-2.5 text-xs focus-within:border-primary max-sm:w-full sm:w-52"
      onSubmit={event => { event.preventDefault(); if (names[cursor]) select(names[cursor]) }}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false) }}>
      <Search size={15} className="shrink-0 text-muted-foreground" />
      <input aria-label="Search F&O stocks" className="min-w-0 flex-1 outline-none placeholder:text-muted-foreground"
        placeholder={current || 'Find an F&O stock'} value={query} autoComplete="off" maxLength={32}
        role="combobox" aria-autocomplete="list" aria-expanded={open} aria-controls={open ? 'nse-stocks' : undefined}
        aria-activedescendant={open && names[cursor] ? 'nse-option-' + cursor : undefined}
        onFocus={() => setOpen(true)} onClick={() => setOpen(true)}
        onChange={e => { setQuery(e.target.value); setOpen(true); setCursor(0) }}
        onKeyDown={event => {
          if (event.key === 'Escape') { setQuery(''); setOpen(false); setCursor(0) }
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            const index = Math.max(0, Math.min(names.length - 1, cursor + (event.key === 'ArrowDown' ? 1 : -1)))
            setOpen(true)
            setCursor(index)
            document.getElementById('nse-option-' + index)?.scrollIntoView({ block: 'nearest' })
          }
        }} />
      {query && <button type="button" aria-label="Clear stock search" onClick={() => { setQuery(''); setCursor(0) }}><X size={14} /></button>}
      {open && <div key={term} id="nse-stocks" role="listbox" aria-label="NSE F&O stocks"
        className="absolute inset-x-0 top-10 z-30 max-h-64 overflow-auto rounded-lg border bg-popover p-1 shadow-xl">
        {names.map((item, i) => <button key={item} type="button" role="option" aria-selected={i === cursor}
          id={'nse-option-' + i} tabIndex={-1} className="flex w-full items-center justify-between rounded-md px-3 py-2.5 font-medium hover:bg-muted aria-selected:bg-accent aria-selected:text-primary"
          onMouseDown={event => event.preventDefault()} onClick={() => select(item)}>
          {shortSymbol(item)}<span className="text-[10px] text-muted-foreground">NSE</span>
        </button>)}
        {!names.length && <p className="p-3 text-muted-foreground">No matching symbols</p>}
      </div>}
    </form>
  )
}

function Desk() {
  const params = useSearchParams()
  const requested = params.get('symbol')?.trim().toUpperCase() || 'NIFTY'
  const symbol = indices.includes(requested) || requested.endsWith('.NS') ? requested : requested + '.NS'
  const { data, error, mutate } = useSWR<{ nse: string[] }>(endpoints.universe, swrFetcher, marketPolling)
  const [guide, showGuide] = useState(false)
  function choose(value: string) {
    window.history.replaceState(null, '', '/intraday?symbol=' + encodeURIComponent(value))
  }
  const unsupported = data && !indices.includes(symbol) && !data.nse.includes(symbol)
  return (
    <div className="space-y-3">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h1 className="text-[23px] font-semibold tracking-tight">Intraday &amp; options</h1>
        <div className="ml-auto flex flex-wrap items-center gap-3 text-xs font-medium">
          <button className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground" aria-expanded={guide} onClick={() => showGuide(!guide)}>
            <CircleHelp size={14} />Data &amp; alerts
          </button>
          <Link href="/stock-selection" className="inline-flex items-center gap-1 text-primary">Stock selection <ArrowUpRight size={14} /></Link>
        </div>
      </header>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="inline-flex gap-1 rounded-lg bg-muted p-1">
          {[...indices, ...(symbol.endsWith('.NS') && !unsupported ? [symbol] : [])].map(item =>
            <button className="rounded-md px-3 py-1.5 text-xs font-medium text-muted-foreground hover:text-foreground aria-pressed:bg-card aria-pressed:text-primary"
              key={item} aria-pressed={symbol === item} onClick={() => choose(item)}>{shortSymbol(item)}</button>)}
        </div>
        {data && <StockPicker key={symbol} stocks={data.nse} symbol={symbol} choose={choose} />}
        {error && !data && <button className="text-xs text-warning" onClick={() => void mutate()}>Stock list unavailable · Retry</button>}
        <div className="ml-auto flex gap-4 text-xs text-muted-foreground min-[1110px]:hidden">
          <a href="#underlying" className="py-1.5 hover:text-primary">Chart ↓</a>
          <a href="#contracts" className="py-1.5 hover:text-primary">Option chain ↓</a>
        </div>
      </div>
      {guide && <div className="panel grid gap-4 p-4 text-xs leading-5 text-muted-foreground md:grid-cols-3">
        <p><strong className="block text-foreground">Underlying prices</strong>
          The last completed minute updates independently from the options report. Public prices can lag. Index levels have no traded share volume. Stock volume compares a 5m bar with the prior 20 bars.</p>
        <p><strong className="block text-foreground">In-app alerts</strong>
          Watch for a five-minute close outside the opening range, zone confirmations, retests, invalidations and volume at least twice average. Only newly observed events trigger, with the page visible and quotes at most 90 seconds old.</p>
        <p><strong className="block text-foreground">Options data</strong>
          The <a href="https://www.nseindia.com/all-reports-derivatives" target="_blank" rel="noreferrer" className="text-primary">NSE closing report</a> uses its own spot for ATM. It can differ from the chart’s last minute. Enter a current premium manually or configure UPSTOX_ACCESS_TOKEN on the API server for broker snapshots. This page cannot place orders.</p>
      </div>}
      {unsupported ? <div className="panel p-6 text-sm">This symbol is outside the NSE F&amp;O list. Choose an index or search the stock list above.</div> :
        <div key={symbol} className="grid min-w-0 items-start gap-3 min-[1110px]:grid-cols-[minmax(0,1.16fr)_minmax(465px,1fr)]">
          <div id="underlying" className="min-w-0 scroll-mt-20"><SessionPanel symbol={symbol} /></div>
          <div id="contracts" className="min-w-0 scroll-mt-20"><OptionChain symbol={symbol} /></div>
        </div>}
    </div>
  )
}

export default function Intraday() {
  return <Suspense fallback={<Skeleton className="h-[70vh]" />}><Desk /></Suspense>
}
