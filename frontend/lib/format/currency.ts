const compact = new Intl.NumberFormat('en-US', {
  notation: 'compact',
  maximumFractionDigits: 2,
})

function currencyPrefix(symbol: string) {
  return /^[a-z]+$/i.test(symbol) ? symbol + '\u00a0' : symbol
}

export function formatCompactCurrency(value: number, currencySymbol = '$') {
  if (!Number.isFinite(value)) return '—'
  const abs = Math.abs(value)
  if (currencySymbol === '₹') {
    const options = { maximumFractionDigits: 2, minimumFractionDigits: 2 }
    if (abs >= 1e7) return `₹${(value / 1e7).toLocaleString('en-IN', options)} Cr`
    if (abs >= 1e5) return `₹${(value / 1e5).toLocaleString('en-IN', options)} L`
  }
  return currencyPrefix(currencySymbol) + (abs >= 1000 ? compact.format(value) : value.toFixed(2))
}

export function formatPrice(value: number | null | undefined, prefix = '') {
  if (value == null || !Number.isFinite(value)) return '—'
  return currencyPrefix(prefix) + value.toLocaleString(prefix === '₹' ? 'en-IN' : 'en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: value && Math.abs(value) < 1 ? 4 : 2,
  })
}

export function percent(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value)) return '—'
  const decimals = value !== 0 && Math.abs(value) < 0.005 ? 3 : 2
  if (Math.abs(value) < 0.0005) return '0.00%'
  return `${value > 0 ? '+' : ''}${value.toFixed(decimals)}%`
}

export function formatValue(value: number | null | undefined, suffix = '', decimals = 2) {
  return value == null || !Number.isFinite(value) ? '—' : value.toFixed(decimals) + suffix
}
