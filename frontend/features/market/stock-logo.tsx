import { ChartNoAxesCombined, Coins, DollarSign, Droplet, Euro, IndianRupee, JapaneseYen, PoundSterling } from 'lucide-react'
import { cn } from '@/lib/utils'
import { popular } from './quotes'

const marketIcons: Record<string, typeof Coins> = {
  XAUUSD: Coins, USOIL: Droplet, EURUSD: Euro, GBPUSD: PoundSterling,
  USDJPY: JapaneseYen, USDINR: IndianRupee, AUDUSD: DollarSign,
}

export function StockLogo({ symbol, className }: { symbol: string; className?: string }) {
  const logo = symbol === 'GOOG' ? 'GOOGL' : symbol
  const MarketIcon = marketIcons[symbol]
  return (
    <span
      aria-hidden
      className={cn(
        'inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-accent text-sm font-semibold text-primary',
        Object.hasOwn(popular, logo) && 'bg-white ring-1 ring-black/5',
        logo === 'AMZN' && 'bg-[#283344]',
        symbol === 'XAUUSD' && 'bg-warning/15 text-warning',
        symbol === 'USOIL' && 'bg-chart-2/10 text-chart-2',
        className,
      )}
    >
      {MarketIcon ? <MarketIcon className="size-[54%]" /> : Object.hasOwn(popular, logo) ? (
        <img
          src={`/logos/${logo}.png`}
          alt=""
          className={cn('size-[60%] object-contain', logo === 'AAPL' && 'invert', logo === 'MSFT' && 'size-[53%]')}
        />
      ) : symbol.startsWith('^') ? <ChartNoAxesCombined size={20} /> : symbol.slice(0, 2)}
    </span>
  )
}
