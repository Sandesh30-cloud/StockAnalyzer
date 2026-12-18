import { useId } from 'react'
import { cn } from '@/lib/utils'
import { changeColor, type Quote } from './quotes'

export function Sparkline({ quote, className }: { quote: Quote; className?: string }) {
  const id = useId()
  const values = quote.sparkline
  const min = Math.min(...values)
  const range = Math.max(...values) - min
  const count = Math.min(values.length, 56)
  if (count < 2) return null

  const points = Array.from({ length: count }, (_, i) => {
    const fraction = i / (count - 1)
    const value = values[Math.round(fraction * (values.length - 1))]
    const y = range === 0 ? 19 : 35 - (value - min) / range * 32
    return `${(fraction * 104).toFixed(1)},${y.toFixed(1)}`
  }).join(' ')

  return (
    <svg aria-hidden viewBox="0 0 104 42" preserveAspectRatio="none" className={cn('overflow-visible', changeColor(quote.change), className)}>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="currentColor" stopOpacity=".22" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points={`0,42 ${points} 104,42`} fill={`url(#${id})`} />
      <polyline points={points} fill="none" stroke="currentColor" strokeWidth={1.65} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}
