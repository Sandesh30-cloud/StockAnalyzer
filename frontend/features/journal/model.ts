import { z } from 'zod'

export const currencies = ['INR', 'USD', 'JPY', 'EUR', 'GBP', 'AUD', 'CAD'] as const
export type Currency = typeof currencies[number]

export function currencyFor(symbol: string): Currency {
  if (/\.(NS|BO)$|INR(=X)?$/.test(symbol)) return 'INR'
  if (/JPY(=X)?$|\.T$/.test(symbol)) return 'JPY'
  return 'USD'
}

export function localDate() {
  const now = new Date()
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)
}

export function monthAt(month: string, offset: number) {
  const date = new Date(month + '-01T00:00:00Z')
  date.setUTCMonth(date.getUTCMonth() + offset)
  return date.toISOString().slice(0, 7)
}

export const ticker = z.string().trim().toUpperCase().regex(/^[\w^][\w.^&=-]{0,31}$/, 'Enter a valid ticker.')
const decimal = z.string().trim().regex(/^(?:\d{1,12}(?:\.\d{0,8})?|\.\d{1,8})$/, 'Use up to 12 digits and 8 decimals.')
const positive = decimal.refine(value => Number(value) > 0, 'Prices and quantity must be positive.')
const calendarDay = z.string().date('Choose a valid date.').refine(value => !value.startsWith('0000'), 'Enter a year from 1 to 9999.')
const fields = z.object({
  id: z.string().min(1).max(80),
  symbol: ticker,
  side: z.enum(['Long', 'Short']),
  currency: z.enum(currencies),
  quantity: positive,
  entry: positive,
  exit: positive,
  costs: decimal,
  opened: calendarDay,
  closed: calendarDay,
  tag: z.string().trim().max(48),
  notes: z.string().trim().max(1000),
}).refine(value => value.closed >= value.opened, 'Exit date must be on or after entry.')
export type Trade = z.infer<typeof fields>

export const tradeSchema = fields.transform((trade, ctx) => {
  if (!Number.isSafeInteger(netMinor(trade))) ctx.addIssue({ code: 'custom', message: 'Trade amount is too large.' })
  return trade
})
export const journalSchema = z.array(tradeSchema)

// Calculate in fixed point so fractional prices and quantities retain precision.
// Round once, after both sides' costs, to the nearest currency unit or cent.
const scale = BigInt(100_000_000)
function fixed(text: string) {
  const [whole, fraction = ''] = text.split('.')
  return BigInt(whole + fraction.padEnd(8, '0'))
}

export function minorUnits(currency: Currency) {
  return currency === 'JPY' ? 1 : 100
}

export function netMinor(trade: Trade): number {
  const move = fixed(trade.exit) - fixed(trade.entry)
  const gross = (trade.side === 'Long' ? move : -move) * fixed(trade.quantity)
  const net = gross - fixed(trade.costs) * scale
  const divisor = scale * scale / BigInt(minorUnits(trade.currency))
  const half = divisor / BigInt(2)
  return Number((net + (net < 0 ? -half : half)) / divisor)
}

export function summarize(rows: Trade[], month: string, currency: Currency) {
  const trades = rows.filter(t => t.currency === currency && t.closed.startsWith(month))
    .sort((a, b) => b.closed.localeCompare(a.closed))
  const days = new Map<string, number>()
  let total = 0
  let wins = 0
  for (const trade of trades) {
    const net = netMinor(trade)
    if (net > 0) wins++
    total += net
    days.set(trade.closed, (days.get(trade.closed) ?? 0) + net)
  }
  return { trades, days, total, wins }
}
