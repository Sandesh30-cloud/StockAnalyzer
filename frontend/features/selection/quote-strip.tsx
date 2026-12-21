'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { Activity, ChevronDown, RefreshCw } from 'lucide-react'
import useSWR from 'swr'
import { marketPolling, swrFetcher } from '@/lib/api/client'
import { endpoints } from '@/lib/api/endpoints'
import { percent } from '@/lib/format/currency'
import { cn } from '@/lib/utils'
import { shortSymbol } from '../order-blocks/types'
import { feedInterval, incoming, nseWindow, quoteAge, quoteState, type Feed } from './monitor'

const indices = ['NIFTY', 'BANKNIFTY']
const number = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const short = new Intl.NumberFormat('en-IN', { notation: 'compact', maximumFractionDigits: 1 })
const time = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', timeStyle: 'medium' })
const date = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const interval = (feed?: Feed) => feedInterval(feed, Math.floor(Date.now() / 1000))

export function useQuotes(stocks: string[], enabled: boolean) {
  const [pins, setPins] = useState(['RELIANCE.NS', 'SBIN.NS', 'HDFCBANK.NS'])
  const key = enabled ? endpoints.selectionQuotes(pins) : null
  const { data, error, isValidating, mutate } = useSWR<Feed>(key, swrFetcher, {
    ...marketPolling, refreshInterval: interval, dedupingInterval: 5000, keepPreviousData: true,
  })
  const [history, setHistory] = useState<{ last?: Feed; before?: Feed }>({})
  useEffect(() => {
    if (error || !data || document.hidden) {
      setHistory({})
      return
    }
    setHistory(old => old.last === data ? old : { last: data, before: old.last })
  }, [data, error])
  useEffect(() => {
    function reset() { if (document.hidden) setHistory({}) }
    document.addEventListener('visibilitychange', reset)
    return () => document.removeEventListener('visibilitychange', reset)
  }, [])
  const [tick, setTick] = useState(() => Math.floor(Date.now() / 1000))
  useEffect(() => {
    if (!enabled) return
    const update = () => { if (!document.hidden) setTick(Math.floor(Date.now() / 1000)) }
    const timer = setInterval(update, 10_000)
    document.addEventListener('visibilitychange', update)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', update) }
  }, [enabled])
  const now = Math.max(tick, data?.checkedAt ?? 0)
  return { pins, setPins, stocks, data, error, isValidating, mutate, now, before: history.last === data ? history.before : history.last }
}

export function QuoteStrip({ feed }: { feed: ReturnType<typeof useQuotes> }) {
  const { pins, setPins, stocks, data, before, error, isValidating, mutate, now } = feed
  const monitoring = nseWindow(now)
  const symbols = [...indices, ...pins]
  const broker = Object.values(data?.quotes ?? {}).filter(q => q.source === 'upstox').length
  return (
    <section className="panel overflow-hidden" aria-label="NSE quote monitor">
      <div className="grid grid-cols-2 divide-border min-[720px]:grid-cols-5 min-[720px]:divide-x">
        {symbols.map((symbol, i) => {
          const q = data?.quotes[symbol]
          const state = quoteState(q, now, !!error)
          const move = q?.previousClose ? 100 * (q.price / q.previousClose - 1) : null
          const delta = q && state === 'recent' && incoming(before?.quotes[symbol], q, now, before?.checkedAt)
          const index = i < 2
          const source = q?.source === 'upstox' ? 'Upstox' : 'Yahoo'
          const label = q?.kind === 'close' ? '1m close' : index && q?.source === 'upstox' ? 'Snapshot' : 'Quote'
          return (
            <div key={i} className={cn('min-w-0 px-2 py-1.5 hover:bg-muted/35 max-[720px]:border-b min-[720px]:px-3 min-[720px]:py-2.5', i === 4 && 'max-[720px]:col-span-2')}>
              <div className="flex flex-wrap items-center justify-between gap-x-1">
                {index ? <span className="text-xs font-semibold">{symbol}</span> :
                  <label className="relative inline-flex min-w-0 max-w-full items-center gap-1 text-xs font-semibold focus-within:ring-2 focus-within:ring-ring">
                    <span className="truncate">{shortSymbol(symbol)}</span><ChevronDown size={13} className="shrink-0 text-muted-foreground" />
                    <select aria-label={'Track F&O stock ' + (i - 1)} value={symbol}
                      className="absolute inset-0 w-full cursor-pointer opacity-0" onChange={event => {
                        const value = event.target.value
                        setPins(old => old.map((name, j) => j === i - 2 ? value : name))
                      }}>
                      {stocks.map(name => <option key={name} value={name} disabled={name !== symbol && pins.includes(name)}>{shortSymbol(name)}</option>)}
                    </select>
                  </label>}
                {q && <span title={source} className={cn('shrink-0 text-[10px] text-muted-foreground', (state === 'delayed' || state === 'failed') && 'text-warning')}>
                  {state === 'failed' ? 'Paused' : state === 'delayed' ? 'Delayed' : source}
                  {monitoring && <span> · {quoteAge(q.asOf, now)}</span>}
                </span>}
              </div>
              <Link href={'/intraday?symbol=' + encodeURIComponent(symbol)} className="block rounded-sm hover:text-primary"
                aria-label={'Open ' + shortSymbol(symbol) + ' intraday and options'}>
                <span className="mt-0.5 flex flex-wrap items-baseline gap-x-2 font-semibold tabular-nums">
                  <span className="text-[16px] tracking-tight">{q ? number.format(q.price) : '—'}</span>
                  {move != null && <span className={cn('text-[11px] font-medium', move > 0 ? 'text-success' : move < 0 && 'text-destructive')}>{percent(move)}</span>}
                </span>
                <span className="flex flex-wrap items-center justify-between gap-x-1 text-[10px] text-muted-foreground">
                  {q ? <>
                    <span title={source + ' · ' + label + ' · ' + date.format(q.asOf * 1000) + ' IST'}>
                      {state === 'recent' ? label + ' ' + time.format(q.asOf * 1000) : date.format(q.asOf * 1000)}
                    </span>
                    {delta ? <span className="text-primary" title={delta.shares.toLocaleString('en-IN') + ' additional reported shares'}>
                      +{short.format(delta.shares)} / {delta.seconds}s</span> :
                      q.volume != null && <span>Vol {short.format(q.volume)}</span>}
                  </> : isValidating ? 'Checking…' : 'Unavailable'}
                </span>
              </Link>
            </div>
          )
        })}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t bg-muted/30 px-3 py-1.5 text-[11px] text-muted-foreground">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Activity size={13} className={cn(!error && monitoring && 'text-primary')} />
          <span className="font-medium text-foreground">{error ? 'Quote refresh failed' : !data ? 'Checking NSE quotes' :
            monitoring ? 'Quote checks every ' + interval(data) / 1000 + 's' : 'NSE session review'}</span>
          <span>IST · Change vs prior close · {broker ? broker + ' Upstox snapshots' : 'Yahoo Finance may lag'}</span>
          {data?.notice && <span className="text-warning">{data.notice}</span>}
        </div>
        <button className="inline-flex items-center gap-1.5 hover:text-foreground" onClick={() => void mutate()}
          disabled={isValidating} aria-label="Refresh tracked quotes">
          {data && 'Checked ' + time.format(data.checkedAt * 1000)}<RefreshCw size={12} className={cn(isValidating && 'animate-spin')} />
        </button>
      </div>
    </section>
  )
}
