'use client'

import { STORAGE_NAMESPACE } from '@/lib/brand'
import { useEffect, useState } from 'react'
import { BookOpenText, Pencil, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Skeleton } from '@/components/ui/skeleton'
import { Calendar } from '@/features/journal/calendar'
import { TradeEditor, type Action } from '@/features/journal/editor'
import {
  currencies, currencyFor, journalSchema, localDate, netMinor, summarize, ticker, type Currency, type Trade,
} from '@/features/journal/model'
import { amount, color, control, displayDate } from '@/features/journal/presentation'
import { cn } from '@/lib/utils'
import { useAccount } from '@/providers/account-provider'

function newTrade(currency: Currency, symbol = ''): Action {
  const today = localDate()
  return {
    kind: 'new',
    row: {
      id: crypto.getRandomValues(new Uint32Array(4)).join('-'), symbol, currency, side: 'Long',
      quantity: '', entry: '', exit: '', costs: '0', opened: today, closed: today, tag: '', notes: '',
    },
  }
}

function read(key: string) {
  return journalSchema.parse(JSON.parse(localStorage.getItem(key) ?? '[]'))
}

export default function JournalPage() {
  const { account, isLoading } = useAccount()
  if (isLoading) return <Skeleton className="h-96 rounded-2xl" />
  const key = STORAGE_NAMESPACE + '.journal.' + (account?.id ?? 'guest')
  return <Journal key={key} storageKey={key} guest={!account} />
}

function Journal({ storageKey, guest }: { storageKey: string; guest: boolean }) {
  const [rows, setRows] = useState<Trade[] | null>(null)
  const [unreadable, setUnreadable] = useState(false)
  const [action, setAction] = useState<Action | null>(null)
  const [currency, setCurrency] = useState<Currency>('INR')
  const [month, setMonth] = useState('')
  const [day, setDay] = useState('')
  const [tag, setTag] = useState('')

  useEffect(() => {
    function load(initial: boolean) {
      try {
        const trades = read(storageKey)
        setRows(trades)
        setUnreadable(false)
        if (initial) {
          const symbol = ticker.safeParse(new URLSearchParams(window.location.search).get('symbol'))
          const unit = symbol.success ? currencyFor(symbol.data) : trades[0]?.currency ?? 'INR'
          setCurrency(unit)
          setMonth((trades.find(t => t.currency === unit)?.closed ?? localDate()).slice(0, 7))
          if (symbol.success) setAction(newTrade(unit, symbol.data))
        }
      } catch {
        setUnreadable(true)
      }
    }
    load(true)
    function sync(event: StorageEvent) {
      if (event.key === storageKey || event.key === null) load(false)
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [storageKey])

  function close() {
    setAction(null)
    if (new URLSearchParams(window.location.search).has('symbol')) {
      window.history.replaceState(null, '', window.location.pathname)
    }
  }

  function changeMonth(next: string) {
    setMonth(next)
    setDay('')
  }

  function save(trade: Trade | null) {
    if (!action) return
    try {
      // Re-read before a write to preserve changes made from another tab.
      const stored = read(storageKey)
      const previous = stored.find(item => item.id === action.row.id)
      if (action.kind === 'new' ? previous : JSON.stringify(previous) !== JSON.stringify(action.row)) {
        setRows(stored)
        close()
        toast.error('This trade changed in another tab. Reopen it to make changes.')
        return
      }
      const next = stored.filter(item => item.id !== action.row.id)
      if (trade) next.unshift(trade)
      localStorage.setItem(storageKey, JSON.stringify(next))
      setRows(next)
      if (trade) {
        setCurrency(trade.currency)
        changeMonth(trade.closed.slice(0, 7))
      } else {
        setDay('')
      }
      setTag('')
      close()
      toast.success(trade ? 'Trade saved' : 'Trade deleted')
    } catch {
      toast.error('Unable to save. Check browser storage and try again.')
    }
  }

  if (unreadable) return (
    <div role="alert" className="panel space-y-4 p-6 text-sm">
      <p>Couldn’t read the journal. Check this browser’s local storage. Existing entries are unchanged.</p>
      <button className="primary-button" onClick={() => window.location.reload()}>Try again</button>
    </div>
  )
  if (!rows || !month) return <Skeleton className="h-96 rounded-2xl" />
  const tags = Array.from(new Set(rows.map(row => row.tag).filter(Boolean))).sort()
  const activeTag = tags.includes(tag) ? tag : ''
  const filtered = activeTag ? rows.filter(t => t.tag === activeTag) : rows
  const months = Array.from(new Set([
    month, localDate().slice(0, 7), ...filtered.filter(t => t.currency === currency).map(t => t.closed.slice(0, 7)),
  ])).sort().reverse()
  const { trades, days, total, wins } = summarize(filtered, month, currency)
  const selected = days.has(day) ? day : ''
  const visible = selected ? trades.filter(t => t.closed === selected) : trades
  const stats = [
    { label: 'Net P&L', value: amount(total, currency), tone: color(total) },
    { label: 'Closed trades', value: trades.length },
    { label: 'Win rate', value: trades.length ? (100 * wins / trades.length).toFixed(1) + '%' : '—' },
    { label: 'Average per trade', value: trades.length ? amount(total / trades.length, currency) : '—' },
  ]
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[25px] font-semibold tracking-tight sm:text-[28px]">Trading journal</h1>
        <button className="primary-button" onClick={() => setAction(newTrade(currency))}><Plus size={16} />Log trade</button>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground">
        <p>Saved in this browser {guest ? 'as a guest' : 'for this account'}. Each currency is tracked separately.</p>
        <div className="flex w-full min-w-0 flex-wrap gap-2 sm:w-auto">
          <select aria-label="Journal currency" className={cn(control, 'w-22 shrink-0')} value={currency}
            onChange={event => { setCurrency(event.target.value as Currency); setDay('') }}>
            {currencies.map(c => <option key={c}>{c}</option>)}
          </select>
          <select aria-label="Filter by setup" className={cn(control, 'min-w-32 max-w-52 flex-1 sm:w-40')} value={activeTag}
            onChange={event => { setTag(event.target.value); setDay('') }}>
            <option value="">All setups</option>
            {tags.map(setup => <option key={setup}>{setup}</option>)}
          </select>
          {months.length > 1 && (
            <select aria-label="Journal month" className={cn(control, 'w-32')} value={month} onChange={e => changeMonth(e.target.value)}>
              {months.map(key => (
                <option key={key} value={key}>
                  {new Date(key + '-01T00:00:00Z').toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' })}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>
      <dl aria-label={'Monthly results for ' + month} className="panel grid grid-cols-2 gap-4 p-4 sm:grid-cols-4 sm:gap-6 sm:p-5">
        {stats.map(stat => (
          <div key={stat.label} className="min-w-0">
            <dt className="text-xs text-muted-foreground">{stat.label}</dt>
            <dd className={cn('mt-1 break-all text-lg font-semibold tracking-tight sm:text-xl', stat.tone)}>{stat.value}</dd>
          </div>
        ))}
      </dl>
      <div className="grid min-w-0 items-start gap-5 min-[1240px]:grid-cols-[1.3fr_1fr]">
        <Calendar {...{ month, currency, days, selected }} onMonth={changeMonth} onSelect={setDay} />
        <section className="panel">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-4 sm:px-5">
            <h2 className="font-semibold">{selected ? displayDate(selected) : 'Closed trades'} · {visible.length}</h2>
            {selected && <button className="text-xs font-medium text-primary" onClick={() => setDay('')}>Show whole month</button>}
          </div>
          {!visible.length ? (
            <div className="flex flex-col items-center gap-3 p-7 text-center text-sm text-muted-foreground sm:p-12">
              <BookOpenText size={28} className="text-primary" />
              <p>{rows.length ? 'No trades match this month and filters.' : 'Log a closed trade to see your returns after costs.'}</p>
              {rows.length > 0 && <button className="font-medium text-primary" onClick={() => {
                setCurrency(rows[0].currency)
                changeMonth(rows[0].closed.slice(0, 7))
                setTag('')
              }}>Show last saved trade</button>}
            </div>
          ) : (
            <ul className="max-h-[520px] divide-y overflow-y-auto">
              {visible.map(row => {
                const net = netMinor(row)
                return (
                  <li key={row.id} className="space-y-2 px-4 py-3 text-xs text-muted-foreground sm:px-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-2">
                        <strong className="truncate text-sm font-semibold text-foreground">{row.symbol}</strong>
                        <span className="rounded bg-muted px-1.5 py-0.5">{row.side}</span>
                      </span>
                      <span className={cn('break-all text-sm font-semibold', color(net))}>{amount(net, currency)}</span>
                    </div>
                    <p>{row.opened !== row.closed && displayDate(row.opened) + ' – '}{displayDate(row.closed)}</p>
                    <p className="break-words leading-5">{row.quantity} units · {row.entry} → {row.exit} · Costs {row.costs}</p>
                    {row.notes && <p className="whitespace-pre-wrap break-words leading-5">{row.notes}</p>}
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium text-primary">{row.tag}</span>
                      <div className="flex">
                        <button className="icon-button" aria-label={'Edit ' + row.symbol} onClick={() => setAction({ kind: 'edit', row })}><Pencil size={15} /></button>
                        <button className="icon-button hover:text-destructive" aria-label={'Delete ' + row.symbol} onClick={() => setAction({ kind: 'delete', row })}><Trash2 size={15} /></button>
                      </div>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      </div>
      {action && <TradeEditor action={action} onClose={close} onSave={save} />}
    </div>
  )
}
