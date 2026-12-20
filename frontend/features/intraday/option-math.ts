export function nearestStrike(rows: { strike: number }[], spot: number | null) {
  if (!rows.length || !spot || !Number.isFinite(spot) || spot <= 0) return -1
  let best = 0
  for (let i = 1; i < rows.length; i++) {
    if (Math.abs(rows[i].strike - spot) < Math.abs(rows[best].strike - spot)) best = i
  }
  return best
}

// Use paise for cash calculations. Charges are the combined cost of both fills
// for the entire position, not a percentage or a per-lot amount.
export function longPremium(lotSize: number, lots: number, entry: number, exit: number | null, fees: number) {
  const qty = lotSize * lots
  if (![lotSize, lots, qty].every(n => Number.isSafeInteger(n) && n > 0)) return null
  function paise(price: number) {
    const rounded = Math.round(price * 100)
    return price >= 0 && Math.abs(price * 100 - rounded) < 1e-6 ? rounded : NaN
  }
  const cost = paise(fees)
  const premium = paise(entry) * qty
  const total = premium + cost
  const proceeds = exit === null ? 0 : paise(exit) * qty
  if (premium <= 0 || ![total, proceeds].every(Number.isSafeInteger)) return null
  return {
    qty,
    premium: premium / 100,
    // Lowest whole-paise price covering the entered costs, before exchange tick rounding.
    breakEven: Math.ceil(total / qty) / 100,
    net: exit === null ? null : (proceeds - total) / 100,
  }
}

// This only governs how frequently to ask the service for updates. A holiday,
// special session or expiring index contract can have different market hours.
export function chainInterval(source: string | undefined, now: number, brokerFallback = false) {
  const ist = new Date(now + 330 * 60_000)
  const minute = ist.getUTCHours() * 60 + ist.getUTCMinutes()
  const weekday = ist.getUTCDay() >= 1 && ist.getUTCDay() <= 5
  if (!weekday || minute < 555 || minute >= 945) return 300_000
  if (source === 'upstox') return 15_000
  return brokerFallback ? 60_000 : 300_000
}
