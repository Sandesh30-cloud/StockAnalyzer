import { ChevronLeft, ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'
import { monthAt, type Currency } from './model'
import { amount, color, displayDate } from './presentation'

interface Props {
  month: string
  onMonth: (month: string) => void
  currency: Currency
  days: Map<string, number>
  selected: string
  onSelect: (day: string) => void
}

export function Calendar({ month, onMonth, currency, days, selected, onSelect }: Props) {
  const first = new Date(month + '-01T00:00:00Z')
  const start = (first.getUTCDay() + 6) % 7
  const last = new Date(first)
  last.setUTCMonth(first.getUTCMonth() + 1, 0)
  const count = last.getUTCDate()
  const title = first.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
  const largest = Math.max(...Array.from(days.values(), Math.abs), 1)
  return (
    <section className="panel @container p-3 sm:p-5" aria-label="Profit and loss by day">
      <div className="mb-4 flex items-center justify-between gap-2">
        <h2 className="font-semibold sm:text-lg">{title}</h2>
        <div className="flex gap-1">
          <button className="icon-button border" aria-label="Previous month" disabled={month === '0001-01'} onClick={() => onMonth(monthAt(month, -1))}><ChevronLeft size={18} /></button>
          <button className="icon-button border" aria-label="Next month" disabled={month === '9999-12'} onClick={() => onMonth(monthAt(month, 1))}><ChevronRight size={18} /></button>
        </div>
      </div>
      <div className="grid grid-cols-7 gap-1 text-xs @lg:gap-1.5">
        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(label => (
          <span key={label} className="mb-1 text-center text-[10px] font-medium text-muted-foreground @sm:text-xs">{label}</span>
        ))}
        {Array.from({ length: count }, (_, i) => {
          const date = month + '-' + String(i + 1).padStart(2, '0')
          const net = days.get(date)
          const label = displayDate(date) + (net == null ? '' : ' · ' + amount(net, currency))
          return (
            <button key={date} disabled={net == null} title={label} aria-label={label}
              aria-pressed={selected === date} onClick={() => onSelect(selected === date ? '' : date)}
              className={cn('relative flex h-12 min-w-0 flex-col items-center justify-between rounded-md border py-1.5 @sm:h-14 @lg:h-16 @lg:rounded-lg @lg:py-2',
                'aria-pressed:ring-2 aria-pressed:ring-primary enabled:hover:border-primary',
                net == null ? 'border-transparent bg-muted/50 text-muted-foreground' : color(net))}
              style={i === 0 ? { gridColumnStart: start + 1 } : undefined}>
              {net !== undefined && <span className="absolute inset-0 rounded-[inherit] bg-current" style={{ opacity: 0.06 + 0.15 * Math.abs(net) / largest }} />}
              <span>{i + 1}</span>
              {net !== undefined && (
                <span className="w-full truncate text-[10px] font-semibold @sm:text-xs">
                  <span className="@3xl:hidden">{amount(net, currency, true)}</span>
                  <span className="hidden @3xl:inline">{amount(net, currency)}</span>
                </span>
              )}
            </button>
          )
        })}
      </div>
      <p className="mt-4 text-xs leading-5 text-muted-foreground">Net P&amp;L in {currency} by exit date. Select a shaded day to filter the trade list.</p>
    </section>
  )
}
