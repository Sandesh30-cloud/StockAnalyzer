import { minorUnits, type Currency } from './model'

export function amount(value: number, currency: Currency, compact = false) {
  const options: Intl.NumberFormatOptions = compact
    ? { notation: 'compact', maximumFractionDigits: 1 }
    : { style: 'currency', currency, signDisplay: 'exceptZero' }
  return (value / minorUnits(currency)).toLocaleString(currency === 'INR' ? 'en-IN' : 'en-US', options)
}

export function color(value: number) {
  return value > 0 ? 'text-success' : value < 0 ? 'text-destructive' : 'text-foreground'
}

export function displayDate(date: string) {
  return new Date(date + 'T00:00:00Z').toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' })
}

export const control = 'h-10 w-full min-w-0 rounded-lg border bg-card px-2.5 text-sm font-normal text-foreground focus-visible:outline-2 focus-visible:outline-primary'
