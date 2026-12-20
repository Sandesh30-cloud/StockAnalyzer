import {
  ArrowLeftRight, BookOpenText, ChartCandlestick, ChartNoAxesCombined, FileChartColumn, Layers3, ChartNoAxesGantt,
  ChartColumnIncreasing, History, LayoutGrid, MoonStar, Newspaper, Radio, Rocket, Star, TrendingUp, UsersRound,
} from 'lucide-react'

export const NAV_GROUPS = [
  {
    title: 'Workspace',
    items: [
      { href: '/', label: 'Overview', icon: LayoutGrid },
      { href: '/intraday', label: 'Intraday & options', icon: Radio },
      { href: '/stock-selection', label: 'Stock selection', icon: ChartNoAxesGantt },
      { href: '/order-blocks', label: 'Order blocks', icon: Layers3 },
      { href: '/search', label: 'Watchlist', icon: Star },
      { href: '/compare', label: 'Compare', icon: ArrowLeftRight },
      { href: '/charts', label: 'Price charts', icon: ChartCandlestick },
    ],
  },
  {
    title: 'Research',
    items: [
      { href: '/forecast', label: 'Forecast', icon: TrendingUp },
      { href: '/volume', label: 'Rising volume', icon: ChartColumnIncreasing },
      { href: '/financials', label: 'Financials', icon: FileChartColumn },
      { href: '/holders', label: 'Holders', icon: UsersRound },
      { href: '/insights', label: 'Insights', icon: ChartNoAxesCombined },
      { href: '/news', label: 'News', icon: Newspaper },
    ],
  },
  {
    title: 'Tools',
    items: [
      { href: '/backtesting', label: 'Backtesting', icon: History },
      { href: '/journal', label: 'Trading journal', icon: BookOpenText },
      { href: '/ipo', label: 'IPO advisor', icon: Rocket },
      { href: '/astrology', label: 'Astrology', icon: MoonStar },
    ],
  },
]
